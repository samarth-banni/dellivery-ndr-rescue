import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.ts";
import type { TmsClient } from "../tms/client.ts";
import { queueAction, recoverWrites, sendIntent } from "./writeback.ts";
import type { AgentState } from "./types.ts";

// Uses only newly created local rows and a simulated TMS.
const prefix = `write-check-${randomUUID()}`;
const ndrs: string[] = [];
const conversations = new Set<string>();
const committed = new Set<string>();
const calls = new Map<string, number>();
const tms = {
  shipment: async () => ({ timeline: [] }),
  writeVerified: async (_awb: string, _kind: string, _payload: unknown, key: string) => {
    calls.set(key, (calls.get(key) ?? 0) + 1);
    if (!committed.has(key)) {
      committed.add(key);
      throw new Error("Simulated lost response after commit");
    }
    return {};
  }
} as unknown as TmsClient;

try {
  for (let index = 0; index < 8; index++) {
    const ndr = `${prefix}-${index}`;
    ndrs.push(ndr);
    await pool.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,
      payment_mode,cod_amount,city,pincode,source) VALUES ($1,$1,'Test','CUSTOMER_NOT_REACHABLE',1,
      now(),'COD',100,'Test','411001','eval')`, [ndr]);
    const inserted = await pool.query("INSERT INTO conversations(ndr_id,origin,state) VALUES ($1,'eval','collecting') RETURNING id", [ndr]);
    conversations.add(inserted.rows[0].id);
  }
  await Promise.all([...conversations].map(async (id, index) => {
    const db = await pool.connect();
    const ndr = ndrs[index];
    try {
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,1))", [ndr]);
      const action = { kind: "reattempt", date: "2026-12-23", slot: "morning", dayOffset: 1 } as const;
      const state: AgentState = { language: "en", phase: "write_pending", pending: action };
      const intent = await queueAction(db, ndr, id, ndr, action, state);
      assert.ok(intent);
      assert.equal((await sendIntent(db, tms, ndr, intent)).status, "uncertain");
    } finally {
      await db.query("SELECT pg_advisory_unlock(hashtextextended($1,1))", [ndr]);
      db.release();
    }
  }));
  await pool.query("UPDATE action_intents SET next_attempt_at=now() WHERE ndr_id=ANY($1)", [ndrs]);
  const resolve = (id: string) => conversations.has(id) ? tms : undefined;
  await Promise.all([recoverWrites(pool, resolve, [...conversations]), recoverWrites(pool, resolve, [...conversations])]);
  const result = await pool.query("SELECT state FROM conversations WHERE ndr_id=ANY($1)", [ndrs]);
  assert.equal(result.rows.filter(row => row.state === "resolved").length, 8);
  assert.equal(committed.size, 8);
  assert.ok([...calls.values()].every(count => count === 2));
  console.log("Eight concurrent shipments recovered with one committed write each.");
} finally {
  try {
    await pool.query("DELETE FROM write_attempts WHERE action_id IN (SELECT id FROM action_intents WHERE ndr_id=ANY($1))", [ndrs]);
    await pool.query("DELETE FROM action_intents WHERE ndr_id=ANY($1)", [ndrs]);
    await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=ANY($1))", [ndrs]);
    await pool.query("DELETE FROM conversations WHERE ndr_id=ANY($1)", [ndrs]);
    await pool.query("DELETE FROM timeline_events WHERE ndr_id=ANY($1)", [ndrs]);
    await pool.query("DELETE FROM ndr_events WHERE ndr_id=ANY($1)", [ndrs]);
  } finally { await pool.end(); }
}
