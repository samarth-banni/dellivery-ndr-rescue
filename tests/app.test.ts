import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";

test("private pilot requires operator credentials for ops, chat and evaluation routes", async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const { app } = createApp(pool, null, { evalEnabled: true, tmsBase: "https://example.invalid", opsPassword: "example" });
  try {
    for (const url of ["/ops","/api/conversations","/api/handoffs","/api/ndrs/id/timeline","/api/ops/metrics"]) {
      assert.equal((await app.inject({ url })).statusCode, 401, url);
    }
    assert.equal((await app.inject({ method: "POST", url: "/api/sync" })).statusCode, 401);
    const headers = { authorization: "Basic " + Buffer.from("ops:example").toString("base64") };
    const evaluation = { method: "POST" as const, url: "/api/eval/conversations", payload: {} };
    assert.equal((await app.inject({ url: "/chat/example" })).statusCode, 401);
    assert.equal((await app.inject(evaluation)).statusCode, 401);
    assert.equal((await app.inject({ url: "/ops", headers })).statusCode, 200);
    assert.equal((await app.inject({ url: "/chat/example", headers })).statusCode, 200);
    assert.equal((await app.inject({ ...evaluation, headers })).statusCode, 400);
  } finally { await app.close(); }
});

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
    assert.equal((await app.inject({ method: "GET", url: "/api/telegram/status" })).json().enabled, false);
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

test("serves the Ops console, chat shell and static assets", async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const { app } = createApp(pool, null);
  try {
    assert.equal((await app.inject({ method: "GET", url: "/" })).headers.location, "/ops");
    const ops = await app.inject({ method: "GET", url: "/ops" });
    assert.equal(ops.statusCode, 200);
    assert.match(ops.body, /Operations overview/);
    const chat = await app.inject({ method: "GET", url: "/chat/00000000-0000-4000-8000-000000000000" });
    assert.equal(chat.statusCode, 200);
    assert.match(chat.body, /Customer chat/);
    for (const asset of ["/assets/app.css", "/assets/ops.js", "/assets/chat.js"]) {
      assert.equal((await app.inject({ method: "GET", url: asset })).statusCode, 200, asset);
    }
  } finally { await app.close(); }
});
