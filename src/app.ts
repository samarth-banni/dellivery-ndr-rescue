import { processReminders } from "./agent/reminders.ts";
import Fastify from "fastify";
import { timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { syncNdrs } from "./ingestion.ts";
import type { TmsClient } from "./tms/client.ts";
import { registerEvalRoutes } from "./agent/routes.ts";
import { ConversationService } from "./agent/service.ts";
import { registerHandoffRoutes } from "./agent/handoffs.ts";
import { z } from "zod";
import { registerOpsRoutes } from "./ops/routes.ts";
import { registerUiRoutes } from "./ui/routes.ts";
import { registerTelegramRoutes, type TelegramConfig } from "./telegram/routes.ts";

export function createApp(pool: Pool, tms: TmsClient | null, options?: {
  evalEnabled: boolean; tmsBase: string; tmsKey?: string; telegram?: TelegramConfig; telegramFetcher?: typeof fetch;
  opsPassword?: string
}) {
  const app = Fastify({ logger: false });
  if (process.env.VERCEL || options?.opsPassword) {
    const expected = Buffer.from("Basic " + Buffer.from("ops:" + options?.opsPassword).toString("base64"));
    app.addHook("onRequest", async (request, reply) => {
      const route = request.routeOptions.url ?? "";
      if (["/health", "/api/cron/maintenance", "/api/telegram/webhook"].includes(route)) return;
      if (!options?.opsPassword) return reply.code(503).send({ error: "Operator authentication unavailable" });
      const supplied = Buffer.from(request.headers.authorization ?? "");
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
        return reply.header("WWW-Authenticate", 'Basic realm="Dellivery Ops"').code(401).send({ error: "Operator sign-in required" });
    });
  }
  const conversations = new ConversationService(pool, tms ?? undefined);
  app.get("/api/cron/maintenance", async (request, reply) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) return reply.code(503).send({ error: "Scheduler authentication unavailable" });
    const supplied = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from("Bearer " + secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return reply.code(401).send({ error: "Unauthorized" });
    await conversations.recoverWrites();
    await processReminders(pool);
    return { status: "ok" };
  });
  registerHandoffRoutes(app, pool);
  registerOpsRoutes(app, pool);
  registerUiRoutes(app);
  if (options?.evalEnabled) registerEvalRoutes(app, pool, options.tmsBase, conversations);
  app.get("/api/telegram/status", async () => ({ enabled: Boolean(options?.telegram) }));
  if (options?.telegram) registerTelegramRoutes(app, pool, conversations, options.telegram, options.telegramFetcher);
  let syncing: Promise<unknown> | null = null;
  function startSync() {
    if (!tms) throw new Error("TMS key is not configured");
    if (!syncing) {
      const onEvent = options?.tmsKey ? (event: Parameters<ConversationService["startFromNdr"]>[0]) =>
        conversations.startFromNdr(event, options.tmsKey!, tms, "poll") : undefined;
      syncing = syncNdrs(pool, tms, onEvent).finally(() => { syncing = null; });
    }
    return syncing;
  }
  async function finishSync() {
    if (syncing) await syncing.catch(() => undefined);
  }
  app.get("/health", async (_request, reply) => {
    try {
      const result = await pool.query("SELECT to_regclass('public.ndr_events') IS NOT NULL AS migrated");
      if (!result.rows[0].migrated) {
        return reply.code(503).send({ status: "unavailable", database: "migration required" });
      }
      return { status: "ok", database: "up", tmsConfigured: Boolean(tms) };
    } catch {
      return reply.code(503).send({ status: "unavailable", database: "down" });
    }
  });
  app.get("/api/ndrs", async (request, reply) => {
    const query = request.query as { limit?: string; offset?: string };
    const limit = Number(query.limit ?? 50);
    const offset = Number(query.offset ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
      return reply.code(400).send({ error: "Invalid pagination" });
    }
    const result = await pool.query(
      "SELECT * FROM ndr_events WHERE source='poll' ORDER BY attempted_at DESC, ndr_id LIMIT $1 OFFSET $2", [limit, offset]
    );
    return { data: result.rows, limit, offset };
  });
  app.post("/api/sync", async (_request, reply) => {
    if (!tms) return reply.code(503).send({ error: "TMS key is not configured" });
    try {
      return await startSync();
    } catch {
      return reply.code(502).send({ error: "Sync failed. Existing events were retained." });
    }
  });
  app.get("/api/ndrs/:id/timeline", async (request) => {
    const { id } = request.params as { id: string };
    const result = await pool.query("SELECT * FROM timeline_events WHERE ndr_id = $1 ORDER BY id", [id]);
    return { data: result.rows };
  });
  app.get("/api/conversations", async () => {
    const result = await pool.query(`SELECT c.id,c.ndr_id,c.state,c.language,c.created_at,n.awb,n.brand,n.reason_code
      FROM conversations c JOIN ndr_events n ON n.ndr_id=c.ndr_id
      WHERE c.origin='poll' ORDER BY c.created_at DESC LIMIT 100`);
    return { data: result.rows };
  });
  app.get("/api/conversations/:id", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    const result = await pool.query(`SELECT c.id,c.ndr_id,c.state,c.language,c.human_takeover,n.awb,n.brand
      FROM conversations c JOIN ndr_events n ON n.ndr_id=c.ndr_id WHERE c.id=$1 AND c.origin='poll'`, [id.data]);
    if (!result.rowCount) return reply.code(404).send({ error: "Conversation not found" });
    const messages = await pool.query("SELECT role,text,created_at FROM messages WHERE conversation_id=$1 ORDER BY id", [id.data]);
    return { ...result.rows[0], messages: messages.rows };
  });
  app.post("/api/conversations/:id/messages", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    const body = z.object({ text: z.string().trim().min(1).max(4000) }).safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const result = await conversations.receive(id.data, body.data.text);
      return result ?? reply.code(404).send({ error: "Conversation not found" });
    } catch {
      return reply.code(502).send({ error: "Unable to process message" });
    }
  });
  return { app, startSync, finishSync, recoverWrites: () => conversations.recoverWrites() };
}
