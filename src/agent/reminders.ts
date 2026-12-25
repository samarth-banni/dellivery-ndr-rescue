import type { Pool } from "pg";
import { say } from "./language.ts";
import type { AgentState } from "./types.ts";

export function onSilence(state: AgentState, reminderSent: boolean) {
  if (reminderSent) {
    const escalated: AgentState = { ...state, phase: "human", outcome: "no_reply" };
    return { state: escalated, text: "" };
  }
  return { state, text: say(state.language, "reminder") };
}

export async function processReminders(pool: Pool, conversationId?: string) {
  const due = await pool.query(`SELECT id FROM conversations
    WHERE reminder_due_at <= now() AND state='collecting' AND ($1::uuid IS NULL OR id=$1)
    ORDER BY reminder_due_at LIMIT 100`, [conversationId ?? null]);
  let processed = 0;
  for (const { id } of due.rows) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const lock = await db.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked", [id]);
      if (!lock.rows[0].locked) { await db.query("ROLLBACK"); continue; }
      const row = (await db.query(`SELECT * FROM conversations
        WHERE id=$1 AND reminder_due_at <= now() AND state='collecting' FOR UPDATE`, [id])).rows[0];
      if (!row) { await db.query("COMMIT"); continue; }
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [row.contact_ref]);
      const suppressed = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [row.contact_ref]);
      const terminal = await db.query(`SELECT 1 FROM shipment_observations WHERE ndr_id=$1
        AND (delivered OR lower(status) IN ('rto','rto_confirmed','returned','cancelled'))`, [row.ndr_id]);
      if (suppressed.rowCount || row.human_takeover || terminal.rowCount) {
        await db.query("UPDATE conversations SET reminder_due_at=NULL WHERE id=$1", [id]);
      } else if (!row.reminder_sent_at) {
        const reminder = onSilence(row.context, false);
        await db.query("INSERT INTO messages(conversation_id,role,text) VALUES ($1,'agent',$2)", [id, reminder.text]);
        await db.query(`UPDATE conversations SET reminder_sent_at=now(),reminder_due_at=now()+interval '30 minutes' WHERE id=$1`, [id]);
        await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,'reminder_sent',$2)", [row.ndr_id, { conversation_id: id }]);
      } else {
        const { state } = onSilence(row.context, true);
        await db.query("UPDATE conversations SET state='human',human_takeover=true,context=$2,reminder_due_at=NULL WHERE id=$1", [id, state]);
        await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,'no_reply_escalated',$2)", [row.ndr_id, { conversation_id: id }]);
      }
      await db.query("COMMIT");
      processed++;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally { db.release(); }
  }
  return processed;
}
