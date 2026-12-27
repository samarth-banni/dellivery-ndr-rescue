import { isOptOut } from "./extract.ts";
import { createHmac } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { saveNdr } from "../ingestion.ts";
import { TmsClient, TmsError } from "../tms/client.ts";
import type { Ndr } from "../tms/types.ts";
import { advanceAgent, finishAction, startAgent } from "./agent.ts";
import { say } from "./language.ts";
import { createGeminiClassifier } from "./gemini.ts";
import { createGeminiLanguageVerifier } from "./gemini-language.ts";
import { createGeminiReply } from "./gemini-reply.ts";
import { maskedIntentText } from "./gemini.ts";
import { readPolicies, policyLanguage } from "./brand-policy.ts";
import type { AgentState } from "./types.ts";
import { queueAction, sendIntent, recoverWrites } from "./writeback.ts";

async function timeline(db: PoolClient, ndr: string, kind: string, details: Record<string, unknown> = {}) {
  await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,$2,$3)", [ndr, kind, details]);
}
async function message(db: PoolClient, id: string, role: "customer" | "agent", text: string) {
  if (text) await db.query("INSERT INTO messages(conversation_id,role,text) VALUES ($1,$2,$3)", [id, role, text]);
}
async function persistState(db: PoolClient, id: string, state: AgentState) {
  await db.query(`UPDATE conversations SET state=$2, language=$3, context=$4,
    resolved_at=CASE WHEN $2 IN ('resolved','closed','opted_out') THEN coalesce(resolved_at,now()) ELSE NULL END
    WHERE id=$1`, [id, state.phase, state.language, state]);
}

export class ConversationService {
  private policies = readPolicies(process.env.BRAND_POLICIES_JSON);
  private pool: Pool;
  private clients = new Map<string, TmsClient>();
  private normalTms?: TmsClient;
  private geminiClassify = createGeminiClassifier({
    enabled: process.env.ENABLE_LLM === "true",
    key: process.env.GEMINI_API_KEY ?? "",
    model: process.env.GEMINI_MODEL || undefined
  });
  private classify = this.geminiClassify;
  private geminiLanguage = createGeminiLanguageVerifier({
    enabled: process.env.ENABLE_LLM === "true" && process.env.ENABLE_GEMINI_LANGUAGE_VERIFY !== "false",
    key: process.env.GEMINI_API_KEY ?? "",
    model: process.env.GEMINI_MODEL || undefined
  });
  private verifyLanguage = this.geminiLanguage;
  private geminiReply = createGeminiReply({
    enabled: process.env.ENABLE_LLM === "true",
    key: process.env.GEMINI_API_KEY ?? "",
    model: process.env.GEMINI_MODEL || undefined
  });
  private async rewriteReply(db: PoolClient, conversationId: string, text: string, language: AgentState["language"]) {
    if (!this.geminiReply) return text;
    const rows = await db.query(`SELECT role,text FROM messages WHERE conversation_id=$1
      ORDER BY created_at DESC,id DESC LIMIT 6`, [conversationId]);
    const context = rows.rows.reverse().map(row => ({
      role: row.role === "customer" ? "user" as const : "model" as const,
      text: row.role === "customer" ? maskedIntentText(row.text as string) : "An approved delivery-support reply was sent."
    }));
    return this.geminiReply(text, language, context);
  }
  constructor(pool: Pool, normalTms?: TmsClient) {
    this.pool = pool;
    this.normalTms = normalTms;
  }

  async recoverWrites() {
    return recoverWrites(this.pool, (id, origin) => origin === "poll" ? this.normalTms : this.clients.get(id), [...this.clients.keys()]);
  }

  async start(awb: string, key: string, base: string, origin: "eval" | "poll" = "eval") {
    const tms = new TmsClient(base, key);
    const ndr = await tms.findNdr(awb);
    if (!ndr) return null;
    return this.startFromNdr(ndr, key, tms, origin);
  }

  async startFromNdr(ndr: Ndr, key: string, tms: TmsClient, origin: "eval" | "poll") {
    if (origin === "poll") {
      const existing = await this.pool.query("SELECT id FROM conversations WHERE ndr_id=$1 AND origin='poll'", [ndr.ndr_id]);
      if (existing.rowCount) return { conversation_id: existing.rows[0].id as string, messages: [] };
    }
    // Evaluators can reuse external NDR IDs and AWBs across independent TMS accounts.
    const namespace = origin === "eval" ? new URL(tms.base).origin : "";
    if (origin === "eval") {
      const localId = createHmac("sha256", key).update(JSON.stringify([namespace, ndr.ndr_id])).digest("hex");
      ndr = { ...ndr, ndr_id: "eval:" + localId };
      await saveNdr(this.pool, ndr, "eval");
    }
    // The phone never enters the event table or logs. Scope suppression to this tenant.
    const identity = ndr.customer.phone?.replace(/\D/g, "") || ndr.awb;
    const contact = createHmac("sha256", key).update(namespace ? JSON.stringify([namespace, identity]) : identity).digest("hex");
    const initial = startAgent(ndr.reason_code, ndr.customer.preferred_language);
    initial.state.language = policyLanguage(initial.state.language, this.policies.get(ndr.brand));
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [contact]);
      const opted = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [contact]);
      const state: AgentState = opted.rowCount ? { language: initial.state.language, phase: "opted_out", outcome: "opt_out" } : initial.state;
      const inserted = await db.query(`INSERT INTO conversations(ndr_id,origin,contact_ref,state,language,context,reminder_due_at)
        VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $4='collecting' THEN now() + interval '30 minutes' END)
        ON CONFLICT (ndr_id) WHERE origin='poll' DO NOTHING RETURNING id`,
        [ndr.ndr_id, origin, contact, state.phase, state.language, state]);
      if (!inserted.rowCount && origin === "poll") {
        const existing = await db.query("SELECT id FROM conversations WHERE ndr_id=$1 AND origin='poll'", [ndr.ndr_id]);
        await db.query("COMMIT");
        return { conversation_id: existing.rows[0].id as string, messages: [] };
      }
      const id: string = inserted.rows[0].id;
      const text = opted.rowCount ? "" : initial.text;
      await message(db, id, "agent", text);
      await timeline(db, ndr.ndr_id, opted.rowCount ? "contact_suppressed" : "customer_contacted", { conversation_id: id });
      await db.query("COMMIT");
      if (origin === "eval") this.clients.set(id, tms);
      return { conversation_id: id, messages: text ? [{ text }] : [] };
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally { db.release(); }
  }

  async receive(id: string, text: string, origin: "poll" | "eval" = "poll") {
    const db = await this.pool.connect();
    let locked = false;
    let ndrLock: string | undefined;
    let contactLock: string | undefined;
    try {
      // Session lock serializes turns while keeping persisted writes outside a long transaction.
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [id]);
      locked = true;
      let row = (await db.query(`SELECT c.*, n.awb, n.reason_code, n.city FROM conversations c
        JOIN ndr_events n ON n.ndr_id=c.ndr_id WHERE c.id=$1`, [id])).rows[0];
      if (!row || row.origin !== origin) return null;
      const tms = this.clients.get(id) ?? (row.origin === "poll" ? this.normalTms : undefined);
      if (!tms) return null;
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,1))", [row.ndr_id]);
      ndrLock = row.ndr_id;
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,2))", [row.contact_ref]);
      contactLock = row.contact_ref;
      row = (await db.query(`SELECT c.*, n.awb, n.brand, n.reason_code, n.city FROM conversations c
        JOIN ndr_events n ON n.ndr_id=c.ndr_id WHERE c.id=$1`, [id])).rows[0];
      const state = row.context as AgentState;
      const suppressed = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [row.contact_ref]);
      if (suppressed.rowCount || state.phase === "opted_out") return { messages: [] };
      await db.query("UPDATE conversations SET reminder_due_at=NULL WHERE id=$1", [id]);
      const repeated = !isOptOut(text) && (await db.query(
        `SELECT 1 FROM messages WHERE conversation_id=$1 AND role='customer' AND text=$2
          AND created_at > now() - interval '1 minute' LIMIT 1 OFFSET 4`, [id, text])).rowCount;
      await message(db, id, "customer", text);
      await timeline(db, row.ndr_id, "customer_message", { conversation_id: id });
      if (repeated) return { messages: [] };
      const result = await advanceAgent(state, text, {
        reason: row.reason_code, city: row.city, policy: this.policies.get(row.brand),
        now: new Date(), classify: this.classify, verifyLanguage: this.verifyLanguage,
        checkPincode: async pin => {
          try {
            const result = await tms.pincode(pin) as { valid?: boolean; serviceable?: boolean };
            return result.valid === true && result.serviceable === true;
          } catch (error) {
            if (error instanceof TmsError && [400, 404, 422].includes(error.status)) return false;
            throw error;
          }
        }
      });
      let reply = result.text;
      let next = result.state;
      if (result.handoff) {
        if (!result.skipRewrite) reply = await this.rewriteReply(db, id, reply, next.language);
        await db.query("BEGIN");
        try {
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [row.contact_ref]);
          const opted = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [row.contact_ref]);
          if (opted.rowCount) {
            await persistState(db, id, { language: next.language, phase: "opted_out", outcome: "opt_out" });
            await db.query("COMMIT");
            return { messages: [] };
          }
          const handoff = await db.query(`INSERT INTO order_support_handoffs(conversation_id,ndr_id,category)
            VALUES ($1,$2,$3) ON CONFLICT (conversation_id) DO UPDATE
            SET category=EXCLUDED.category,status='open',resolved_at=NULL RETURNING id`, [id, row.ndr_id, result.handoff]);
          await persistState(db, id, next);
          if (handoff.rowCount) {
            await timeline(db, row.ndr_id, "order_support_handoff", { handoff_id: handoff.rows[0].id, category: result.handoff });
            await message(db, id, "agent", reply);
            await timeline(db, row.ndr_id, "agent_message", { conversation_id: id });
          }
          await db.query("COMMIT");
          return { messages: handoff.rowCount ? [{ text: reply }] : [] };
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        }
      }
      if (result.action) {
        const action = result.action;
        const intent = await queueAction(db, row.ndr_id, id, row.contact_ref, action, next);
        const sent = intent ? await sendIntent(db, tms, row.awb, intent) : undefined;
        if (action.kind === "opt-out") {
          // Suppression remains effective even when the TMS is temporarily unavailable.
          const finished = finishAction(next, action, sent?.status === "confirmed");
          next = finished.state;
          reply = finished.text;
        } else if (sent?.status === "uncertain" && !sent.review_required) {
          next = { ...next, phase: "write_pending" };
          reply = say(next.language, "failed");
        } else {
          const finished = finishAction(next, action, sent?.status === "confirmed", sent?.rejection);
          next = finished.state;
          reply = finished.text;
        }
      }
      if (!result.skipRewrite && !result.action && next.phase === "collecting" && !next.outcome)
        reply = await this.rewriteReply(db, id, reply, next.language);
      await persistState(db, id, next);
      await message(db, id, "agent", reply);
      if (reply) await timeline(db, row.ndr_id, "agent_message", { conversation_id: id });
      return { messages: reply ? [{ text: reply }] : [] };
    } finally {
      try {
        if (contactLock) await db.query("SELECT pg_advisory_unlock(hashtextextended($1,2))", [contactLock]);
        if (ndrLock) await db.query("SELECT pg_advisory_unlock(hashtextextended($1,1))", [ndrLock]);
        if (locked) await db.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [id]);
      } catch {
        db.release(true);
        throw new Error("Unable to release conversation lock");
      }
      db.release();
    }
  }
}
