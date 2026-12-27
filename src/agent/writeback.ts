import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { TmsClient, TmsError } from "../tms/client.ts";
import { finishAction } from "./agent.ts";
import { say } from "./language.ts";
import type { Action, AgentState } from "./types.ts";

type Intent = {
  id: string; ndr_id: string; conversation_id: string; kind: Action["kind"];
  payload: Record<string, unknown>; idempotency_key: string;
  status: "pending" | "sending" | "confirmed" | "uncertain" | "failed";
  attempt_count: number; review_required: boolean; rejection: number | null;
};
const maxAttempts = 5;

function payloadFor(action: Action): Record<string, unknown> {
  switch (action.kind) {
    case "reattempt": return { date: action.date, slot: action.slot, note: "Customer confirmed via chat" };
    case "address": return { line1: action.line1, landmark: action.landmark, city: action.city, pincode: action.pincode };
    case "payment-mode": return { mode: "prepaid" };
    case "rto": return { reason: "Customer confirmed return" };
    case "opt-out": return {};
  }
}

async function event(db: PoolClient, ndr: string, kind: string, details: Record<string, unknown>) {
  await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,$2,$3)", [ndr, kind, details]);
}

// Caller holds the NDR session lock. Persist the action and conversation state
// together before making any external request.
export async function queueAction(db: PoolClient, ndr: string, conversation: string, contact: string,
  action: Action, state: AgentState): Promise<Intent | null> {
  const payload = payloadFor(action);
  await db.query("BEGIN");
  try {
    const owner = await db.query(`SELECT origin || ':' || coalesce(contact_ref,'') AS scope
      FROM conversations WHERE id=$1 AND ndr_id=$2`, [conversation, ndr]);
    if (!owner.rowCount) throw new Error("Conversation does not own this NDR");
    const scope = owner.rows[0].scope;
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,3))", [ndr]);
    if (action.kind !== "opt-out") {
      const conflict = await db.query(`SELECT 1 FROM action_intents WHERE ndr_id=$1 AND kind<>$2 AND scope=$3 AND superseded_at IS NULL
        AND status IN ('pending','sending','uncertain','confirmed') AND (kind='rto' OR $2='rto')
        AND kind<>'opt-out' LIMIT 1`, [ndr, action.kind, scope]);
      if (conflict.rowCount) {
        await event(db, ndr, "write_conflict", { kind: action.kind });
        await db.query("COMMIT");
        return null;
      }
    }
    const current = (await db.query(`SELECT *, payload=$3::jsonb AS same_payload FROM action_intents
      WHERE ndr_id=$1 AND kind=$2 AND scope=$4 AND superseded_at IS NULL FOR UPDATE`,
      [ndr, action.kind, payload, scope])).rows[0];
    let intent: Intent = current;
    if (current && !current.same_payload) {
      const reschedule = current.status === "confirmed" && action.kind === "reattempt"
        && current.conversation_id === conversation;
      const correction = current.status === "failed" && current.rejection === 422
        && ["reattempt", "address"].includes(action.kind) && current.conversation_id === conversation;
      if (!reschedule && !correction) {
        await event(db, ndr, "write_conflict", { action_id: current.id });
        await db.query("COMMIT");
        return null;
      }
      await db.query("UPDATE action_intents SET superseded_at=now() WHERE id=$1", [current.id]);
    }
    if (!current?.same_payload) {
      const id = randomUUID();
      intent = (await db.query(`INSERT INTO action_intents(id,ndr_id,conversation_id,kind,payload,idempotency_key,scope)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [id, ndr, conversation, action.kind, payload, `ndr-${id}`, scope])).rows[0];
    }
    if (action.kind === "opt-out") {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [contact]);
      await db.query("INSERT INTO opt_outs(contact_ref) VALUES ($1) ON CONFLICT DO NOTHING", [contact]);
      const cancelled = await db.query(`UPDATE order_support_handoffs h SET status='cancelled',resolved_at=now()
        FROM conversations c WHERE c.id=h.conversation_id AND c.contact_ref=$1 AND h.status='open'
        RETURNING h.id,h.ndr_id`, [contact]);
      for (const handoff of cancelled.rows) {
        await event(db, handoff.ndr_id, "order_support_cancelled", { handoff_id: handoff.id });
      }
    }
    await db.query("UPDATE conversations SET state=$2,language=$3,context=$4 WHERE id=$1",
      [conversation, state.phase, state.language, state]);
    if (!current?.same_payload) await event(db, ndr, "write_requested", { action_id: intent.id, kind: action.kind });
    await db.query("COMMIT");
    return intent;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

// Caller holds the NDR session lock. Each recovery attempt reuses the
// persisted payload and idempotency key, including after a process crash.
export async function sendIntent(db: PoolClient, tms: TmsClient, awb: string, intent: Intent): Promise<Intent> {
  if (intent.status === "confirmed" || intent.status === "failed" || intent.review_required) return intent;
  if (intent.attempt_count >= maxAttempts) {
    await db.query("UPDATE action_intents SET review_required=true,updated_at=now() WHERE id=$1", [intent.id]);
    await event(db, intent.ndr_id, "write_review_required", { action_id: intent.id });
    return { ...intent, review_required: true };
  }
  const attempt = intent.attempt_count + 1;
  await db.query(`UPDATE action_intents SET status='sending',attempt_count=$2,updated_at=now(),
    next_attempt_at=now()+interval '1 minute' WHERE id=$1`, [intent.id, attempt]);
  let status: Intent["status"];
  let reconciled = false;
  intent.rejection = null;
  try {
    if (intent.kind !== "opt-out") {
      const shipment = await tms.shipment(awb) as { awb?: string; status?: string; timeline?: { idempotency_key?: string; status?: string }[] };
      if (intent.status === "uncertain" || intent.status === "sending") {
        reconciled = shipment.awb === awb && Array.isArray(shipment.timeline) &&
          shipment.timeline.some(entry => entry?.idempotency_key === intent.idempotency_key && entry.status === "confirmed");
        await event(db, intent.ndr_id, "write_reconcile_checked", {
          action_id: intent.id, timeline_entries: Array.isArray(shipment.timeline) ? shipment.timeline.length : null
        });
      }
      const status = shipment.status?.toLowerCase();
      if (!reconciled && ((shipment.awb && shipment.awb !== awb) ||
          (status && /^(?:delivered|rto(?:_.*)?|returned|cancelled)$/.test(status)) ||
          (intent.kind === "address" && status === "out_for_delivery"))) {
        if (intent.kind === "rto" && intent.attempt_count > 0 && /^(rto(_.*)?|returned)$/.test(status ?? "")) {
          throw new Error("Return status without matching confirmation");
        }
        throw new TmsError(409, "Shipment state no longer permits the requested change");
      }
    }
    if (!reconciled) await tms.writeVerified(awb, intent.kind, intent.payload, intent.idempotency_key);
    status = "confirmed";
  } catch (error) {
    intent.rejection = error instanceof TmsError ? error.status : null;
    status = error instanceof TmsError && error.status >= 400 && error.status < 500
      && ![408, 429].includes(error.status) ? "failed" : "uncertain";
  }
  const review = status === "uncertain" && attempt >= maxAttempts;
  const delay = Math.min(300, 5 * 2 ** (attempt - 1));
  await db.query(`UPDATE action_intents SET status=$2,review_required=$3,updated_at=now(),
    rejection=$5,next_attempt_at=now()+($4 * interval '1 second') WHERE id=$1`, [intent.id, status, review, delay, intent.rejection]);
  await db.query("INSERT INTO write_attempts(action_id,result) VALUES ($1,$2)", [intent.id, status]);
  await event(db, intent.ndr_id, `write_${status}`, { action_id: intent.id, attempt });
  if (review) await event(db, intent.ndr_id, "write_review_required", { action_id: intent.id });
  return { ...intent, status, attempt_count: attempt, review_required: review };
}

type ResolveTms = (conversation: string, origin: string) => TmsClient | undefined;
export async function recoverWrites(pool: Pool, resolveTms: ResolveTms, activeEvalIds: string[] = []) {
  const due = await pool.query(`SELECT a.id,a.ndr_id,a.conversation_id,c.origin,n.awb
    FROM action_intents a JOIN conversations c ON c.id=a.conversation_id
    JOIN ndr_events n ON n.ndr_id=a.ndr_id
    WHERE a.superseded_at IS NULL AND (c.origin='poll' OR c.id=ANY($1::uuid[]))
      AND ((a.status IN ('pending','sending','uncertain') AND NOT a.review_required AND a.next_attempt_at<=now())
      OR ((a.status IN ('confirmed','failed') OR a.review_required) AND EXISTS (
        SELECT 1 FROM conversations waiting WHERE waiting.ndr_id=a.ndr_id AND waiting.origin=c.origin
        AND waiting.contact_ref IS NOT DISTINCT FROM c.contact_ref AND waiting.state='write_pending'
        AND waiting.context->'pending'->>'kind'=a.kind)))
    ORDER BY a.next_attempt_at LIMIT 100`, [activeEvalIds]);
  let processed = 0;
  async function processRow(row: typeof due.rows[number]) {
    const tms = resolveTms(row.conversation_id, row.origin);
    if (!tms) return 0;
    const db = await pool.connect();
    let locked = false;
    try {
      const lock = await db.query("SELECT pg_try_advisory_lock(hashtextextended($1,1)) AS locked", [row.ndr_id]);
      locked = lock.rows[0].locked;
      if (!locked) return 0;
      const fresh = (await db.query(`SELECT * FROM action_intents WHERE id=$1 AND superseded_at IS NULL AND
        (status IN ('confirmed','failed') OR review_required OR next_attempt_at<=now())`, [row.id])).rows[0] as (Intent & { scope: string }) | undefined;
      if (!fresh) return 0;
      const result = await sendIntent(db, tms, row.awb, fresh);
      if (result.status === "confirmed" || result.status === "failed" || result.review_required) {
        const waiting = await db.query(`SELECT id,context FROM conversations WHERE ndr_id=$1
          AND origin || ':' || coalesce(contact_ref,'')=$3 AND state='write_pending' AND context->'pending'->>'kind'=$2`, [result.ndr_id, result.kind, fresh.scope]);
        for (const conversation of waiting.rows) {
          const state = conversation.context as AgentState;
          if (!state.pending) continue;
          const finished = finishAction(state, state.pending, result.status === "confirmed", result.rejection);
          await db.query("BEGIN");
          try {
            await db.query(`UPDATE conversations SET state=$2,language=$3,context=$4,
              resolved_at=CASE WHEN $2='resolved' THEN now() ELSE resolved_at END WHERE id=$1`,
              [conversation.id, finished.state.phase, finished.state.language, finished.state]);
            await db.query("INSERT INTO messages(conversation_id,role,text) VALUES ($1,'agent',$2)", [conversation.id, finished.text]);
            await event(db, result.ndr_id, "agent_message", { conversation_id: conversation.id });
            await db.query("COMMIT");
          } catch (error) { await db.query("ROLLBACK"); throw error; }
        }
      }
      return 1;
    } catch {
      // A later cycle can retry this shipment without blocking other customers.
      return 0;
    } finally {
      if (locked) {
        try { await db.query("SELECT pg_advisory_unlock(hashtextextended($1,1))", [row.ndr_id]); }
        catch { db.release(true); return 0; }
      }
      db.release();
    }
  }
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, due.rows.length) }, async () => {
    while (cursor < due.rows.length) {
      const row = due.rows[cursor++];
      const count = await processRow(row);
      processed += count;
    }
  }));
  return processed;
}
