import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";

test("health reports migration readiness", async () => {
  let migrated = false;
  const pool = { query: async () => ({ rows: [{ migrated }] }) } as unknown as Pool;
  const { app } = createApp(pool, null);
  try {
    assert.equal((await app.inject({ method: "GET", url: "/health" })).statusCode, 503);
    migrated = true;
    const response = await app.inject({ method: "GET", url: "/health" });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().database, "up");
  } finally {
    await app.close();
  }
});

test("list validates pagination and sync requires a TMS key", async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const { app } = createApp(pool, null);
  try {
    assert.equal((await app.inject({ method: "GET", url: "/api/ndrs?limit=101" })).statusCode, 400);
    assert.equal((await app.inject({ method: "GET", url: "/api/ndrs?limit=10" })).json().limit, 10);
    assert.equal((await app.inject({ method: "POST", url: "/api/sync" })).statusCode, 503);
  } finally {
    await app.close();
  }
});
