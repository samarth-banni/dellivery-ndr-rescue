import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { saveNdr, syncNdrs } from "../src/ingestion.ts";
import type { Ndr } from "../src/tms/types.ts";
import type { TmsClient } from "../src/tms/client.ts";

const event: Ndr = {
  ndr_id: "ndr-test", awb: "awb-test", brand: "test",
  reason_code: "ADDRESS_ISSUE", courier_remark: "incomplete",
  attempt_no: 1, attempted_at: "2026-12-21T10:00:00Z",
  payment_mode: "COD", cod_amount: 500,
  customer: { preferred_language: null }, address: { city: "Pune", pincode: "411001" }
};

function makePool() {
  const ids = new Set<string>();
  const statements: string[] = [];
  const client = {
    async query(sql: string, args: unknown[] = []) {
      statements.push(sql.trim());
      if (sql.includes("INSERT INTO ndr_events")) {
        const id = String(args[0]);
        const exists = ids.has(id);
        ids.add(id);
        return { rowCount: exists ? 0 : 1 };
      }
      return { rowCount: 1 };
    },
    release() {}
  };
  return { pool: { connect: async () => client } as unknown as Pool, statements };
}

test("repeated NDRs create one timeline entry", async () => {
  const { pool, statements } = makePool();
  assert.equal(await saveNdr(pool, event), true);
  assert.equal(await saveNdr(pool, event), false);
  assert.equal(statements.filter(sql => sql.includes("INSERT INTO timeline_events")).length, 1);
  assert.equal(statements.filter(sql => sql === "COMMIT").length, 2);
});

test("sync follows next_page and deduplicates across pages", async () => {
  const { pool } = makePool();
  const pages: number[] = [];
  const tms = {
    async page(page: number) {
      pages.push(page);
      return { data: [event], next_page: page === 1 ? 2 : null };
    }
  } as unknown as TmsClient;
  assert.deepEqual(await syncNdrs(pool, tms), { seen: 2, inserted: 1, pages: 2 });
  assert.deepEqual(pages, [1, 2]);
});

test("sync rejects repeated pagination cursors", async () => {
  const { pool } = makePool();
  const tms = { page: async () => ({ data: [], next_page: 1 }) } as unknown as TmsClient;
  await assert.rejects(syncNdrs(pool, tms), /repeated a page/);
});
