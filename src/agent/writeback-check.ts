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
  const ndr = ndrs[0];
  const [owner] = conversations;
  const action = { kind: "reattempt", date: "2026-12-23", slot: "evening", dayOffset: 1 } as const;
  async function enqueue(id: string, booking: AgentState["pending"] = action) {
    assert.ok(booking);
    const db = await pool.connect();
    try {
      return await queueAction(db, ndr, id, ndr, booking, { language: "en", phase: "write_pending", pending: booking });
    } finally { db.release(); }
  }
  const concurrent = await Promise.all(Array.from({ length: 20 }, () => enqueue(owner)));
  const next = concurrent[0];
  assert.ok(next && !committed.has(next.idempotency_key));
  assert.ok(concurrent.every(item => item?.id === next.id));
  assert.equal(await enqueue(owner, { ...action, slot: "morning" }), null);
  const history = await pool.query("SELECT status FROM action_intents WHERE ndr_id=$1 AND superseded_at IS NOT NULL", [ndr]);
  assert.deepEqual(history.rows, [{ status: "confirmed" }]);
  const other = await pool.query("INSERT INTO conversations(ndr_id,origin,state,contact_ref) VALUES ($1,'eval','collecting','second') RETURNING id", [ndr]);
  const isolated = await enqueue(other.rows[0].id);
  assert.ok(isolated && isolated.idempotency_key !== next.idempotency_key);
  await assert.rejects(pool.query("UPDATE action_intents SET idempotency_key=$1 WHERE id=$2",
    [next.idempotency_key, isolated.id]), { code: "23505" });
  const ret = await pool.query("INSERT INTO conversations(ndr_id,origin,state,contact_ref) VALUES ($1,'eval','collecting','third') RETURNING id", [ndr]);
  const rto = await enqueue(ret.rows[0].id, { kind: "rto" });
  assert.ok(rto);
  const client = await pool.connect();
  try {
    const lost = await sendIntent(client, tms, ndr, rto);
    assert.equal(lost.status, "uncertain");
    const recovered = {
      ...tms,
      shipment: async () => ({ awb: ndr, status: "rto", timeline: [{ idempotency_key: rto.idempotency_key, status: "confirmed" }] })
    } as unknown as TmsClient;
    assert.equal((await sendIntent(client, recovered, ndr, lost)).status, "confirmed");
    assert.equal(calls.get(rto.idempotency_key), 1);
    console.log("RTO recovered from the confirmed timeline without another write.");
  } finally { client.release(); }
  console.log("20 simultaneous reschedules shared one fresh key. Tenant isolation and duplicate rejection passed.");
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
