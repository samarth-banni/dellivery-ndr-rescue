import { test } from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { TmsError, type TmsClient } from "../src/tms/client.ts";
import { sendIntent } from "../src/agent/writeback.ts";

const initial = {
  id: "action-1", ndr_id: "ndr-1", conversation_id: "chat-1", kind: "reattempt" as const,
  payload: { date: "2026-12-23", slot: "morning" }, idempotency_key: "stable-key",
  status: "pending" as const, attempt_count: 0, review_required: false, rejection: null
};

function database() {
  const queries: { sql: string; values: unknown[] }[] = [];
  const db = { query: async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values });
    return { rows: [], rowCount: 1 };
  } } as unknown as PoolClient;
  return { db, queries };
}

test("a lost successful response is replayed with the original key and payload", async () => {
  const { db, queries } = database();
  const writes: { payload: Record<string, unknown>; key: string }[] = [];
  const committed = new Set<string>();
  const tms = {
    shipment: async () => ({ timeline: [{ event: "reattempt" }] }),
    writeVerified: async (_awb: string, _kind: string, payload: Record<string, unknown>, key: string) => {
      writes.push({ payload, key });
      if (!committed.has(key)) {
        committed.add(key);
        throw new Error("Response lost after commit");
      }
      return {};
    }
  } as unknown as TmsClient;
  const uncertain = await sendIntent(db, tms, "awb-1", initial);
  assert.equal(uncertain.status, "uncertain");
  const confirmed = await sendIntent(db, tms, "awb-1", uncertain);
  assert.equal(confirmed.status, "confirmed");
  assert.equal(committed.size, 1);
  assert.deepEqual(writes[0], writes[1]);
  assert.ok(queries.some(q => q.values.includes("write_reconcile_checked") ||
    q.values.includes("write_reconcile_unavailable") || q.values.includes("write_uncertain")));
});

test("permanent rejection stops and repeated uncertainty requires review", async () => {
  const { db } = database();
  const rejected = { shipment: async () => ({status:"ndr"}), writeVerified: async () => { throw new TmsError(400, "rejected"); } } as unknown as TmsClient;
  assert.equal((await sendIntent(db, rejected, "awb-1", initial)).status, "failed");
  const unavailable = {
    shipment: async () => ({ timeline: [] }),
    writeVerified: async () => { throw new TmsError(429, "busy"); }
  } as unknown as TmsClient;
  const result = await sendIntent(db, unavailable, "awb-1", { ...initial, status: "uncertain", attempt_count: 4 });
  assert.equal(result.status, "uncertain");
  assert.equal(result.review_required, true);
});

test("a crash during sending reuses the persisted key on recovery", async () => {
  const { db } = database();
  let key = "";
  const tms = {
    shipment: async () => ({ timeline: [] }),
    writeVerified: async (_awb: string, _kind: string, _payload: unknown, supplied: string) => { key = supplied; }
  } as unknown as TmsClient;
  const result = await sendIntent(db, tms, "awb-1", { ...initial, status: "sending", attempt_count: 1 });
  assert.equal(result.status, "confirmed");
  assert.equal(key, initial.idempotency_key);
});
