import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import type { ConversationService } from "../agent/service.ts";
import { TelegramApi } from "./api.ts";
import { say } from "../agent/language.ts";

export type TelegramConfig = { token: string; username: string; webhookSecret: string };
const bodySchema = z.object({
  update_id: z.number().int().nonnegative(),
  message: z.object({
    text: z.string().max(4000).optional(),
    chat: z.object({ id: z.union([z.string(), z.number().safe().transform(String)]) })
  }).optional()
});

function secretMatches(actual: string | undefined, expected: string) {
  if (!actual) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function registerTelegramRoutes(
  app: FastifyInstance,
  pool: Pool,
  conversations: ConversationService,
  config: TelegramConfig,
  fetcher?: typeof fetch
) {
  const api = new TelegramApi(config.token, fetcher);
  const bot = config.username.replace(/^@/, "");

  async function deliver(updateId: number) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const update = (await db.query("SELECT * FROM telegram_updates WHERE update_id=$1 FOR UPDATE", [updateId])).rows[0];
      if (update?.status === "pending_delivery") {
        const linked = (await db.query(`SELECT c.contact_ref,c.language FROM telegram_chats t
          JOIN conversations c ON c.id=t.conversation_id WHERE t.chat_id=$1`, [update.chat_id])).rows[0];
        let suppressed = false;
        if (linked) {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [linked.contact_ref]);
          suppressed = Boolean((await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [linked.contact_ref])).rowCount);
        }
        for (const text of update.reply_texts as string[]) {
          if (!suppressed || text === say(linked.language, "opt")) await api.sendMessage(update.chat_id, text);
        }
        await db.query("UPDATE telegram_updates SET status='completed',updated_at=now() WHERE update_id=$1", [updateId]);
      }
      await db.query("COMMIT");
    } catch (error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }

  app.post("/api/ops/conversations/:id/telegram-link", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    const conversation = await pool.query("SELECT state FROM conversations WHERE id=$1 AND origin='poll'", [id.data]);
    if (!conversation.rowCount) return reply.code(404).send({ error: "Conversation not found" });
    if (["resolved", "closed", "opted_out", "write_pending"].includes(conversation.rows[0].state))
      return reply.code(409).send({ error: "Conversation is not available for Telegram" });
    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    await pool.query("INSERT INTO telegram_links(conversation_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '30 minutes')",
      [id.data, tokenHash]);
    return { url: `https://t.me/${bot}?start=${token}`, expires_in_seconds: 1800 };
  });

  app.post("/api/telegram/webhook", async (request, reply) => {
    if (!secretMatches(request.headers["x-telegram-bot-api-secret-token"] as string | undefined, config.webhookSecret))
      return reply.code(401).send({ error: "Unauthorized" });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid update" });
    const update = parsed.data;
    const msg = update.message;
    if (!msg?.text) return { ok: true };

    const inserted = await pool.query(`INSERT INTO telegram_updates(update_id,status)
      VALUES ($1,'processing') ON CONFLICT (update_id) DO NOTHING RETURNING update_id`, [update.update_id]);
    if (!inserted.rowCount) {
      try { await deliver(update.update_id); }
      catch { return reply.code(503).send({ error: "Telegram reply delivery pending" }); }
      return { ok: true };
    }

    const text = msg.text.trim();
    const start = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([a-f\d]{64}))?$/iu);
    let chatId = String(msg.chat.id);
    let replies: string[] = [];
    try {
      if (start?.[1]) {
        const db = await pool.connect();
        try {
          await db.query("BEGIN");
          const tokenHash = createHash("sha256").update(start[1]).digest("hex");
          const link = await db.query(`SELECT l.conversation_id,l.consumed_at,c.state FROM telegram_links l
            JOIN conversations c ON c.id=l.conversation_id WHERE l.token_hash=$1 AND l.expires_at>now() FOR UPDATE OF l`, [tokenHash]);
          if (!link.rowCount) throw new Error("Telegram link is invalid or expired");
          const conversationId = link.rows[0].conversation_id as string;
          if (["resolved", "closed", "opted_out", "write_pending"].includes(link.rows[0].state as string))
            throw new Error("Conversation is not active");
          const existing = await db.query("SELECT conversation_id,chat_id FROM telegram_chats WHERE chat_id=$1 OR conversation_id=$2 FOR UPDATE", [chatId, conversationId]);
          const alreadyLinked = existing.rows.some(row => row.conversation_id === conversationId && row.chat_id === chatId);
          if (existing.rowCount && !alreadyLinked)
            throw new Error("Telegram chat is already linked");
          if (link.rows[0].consumed_at && !alreadyLinked) throw new Error("Telegram link was already used");
          await db.query(`INSERT INTO telegram_chats(conversation_id,chat_id) VALUES ($1,$2)
            ON CONFLICT (conversation_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,linked_at=now()`, [conversationId, chatId]);
          await db.query("UPDATE telegram_links SET consumed_at=now() WHERE token_hash=$1 AND consumed_at IS NULL", [tokenHash]);
          await db.query("INSERT INTO timeline_events(ndr_id,kind,details) SELECT ndr_id,'telegram_linked',$2 FROM conversations WHERE id=$1",
            [conversationId, { conversation_id: conversationId, channel: "telegram" }]);
          const last = await db.query("SELECT text FROM messages WHERE conversation_id=$1 AND role='agent' ORDER BY id DESC LIMIT 1", [conversationId]);
          replies = last.rowCount ? [last.rows[0].text as string] : [];
          await db.query("COMMIT");
        } catch (error) { await db.query("ROLLBACK"); throw error; }
        finally { db.release(); }
      } else if (start) {
        replies = ["Hi 👋 Open the secure Dellivery chat link from the operations team to connect your delivery."];
      } else {
        const linked = await pool.query("SELECT conversation_id FROM telegram_chats WHERE chat_id=$1", [chatId]);
        if (!linked.rowCount) replies = ["Please open the secure Dellivery chat link from the operations team first."];
        else replies = (await conversations.receive(linked.rows[0].conversation_id as string, text))?.messages.map(item => item.text) ?? [];
      }
    } catch {
      replies = ["Sorry, I couldn’t process that message. Please try again or use the Dellivery chat link."];
    }
    await pool.query(`UPDATE telegram_updates SET status='pending_delivery',chat_id=$2,reply_texts=$3,updated_at=now()
      WHERE update_id=$1`, [update.update_id, chatId, JSON.stringify(replies)]);
    try {
      await deliver(update.update_id);
      return { ok: true };
    } catch {
      // Keep a durable reply record so Telegram retries delivery without re-running shipment actions.
      return reply.code(503).send({ error: "Telegram reply delivery pending" });
    }
  });
}
