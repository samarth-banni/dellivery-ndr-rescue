import { test } from "node:test";
import assert from "node:assert/strict";
import { TmsClient, TmsError } from "../src/tms/client.ts";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const limiter = { acquire: async () => {} };
const pause = async () => {};

test("AWB lookup rejects a mismatched shipment even if the server returns it first", async () => {
  const row = { ndr_id: "one", awb: "wrong", brand: "Test", reason_code: "ADDRESS_ISSUE",
    courier_remark: "", attempt_no: 1, attempted_at: "", payment_mode: "COD", cod_amount: 1,
    customer: {}, address: { city: "Pune", pincode: "411001" } };
  const client = new TmsClient("https://example.test", "test", { limiter, fetcher: async () =>
    ok({ data: [row, { ...row, awb: "correct" }], page: 1, per_page: 50, total: 2, next_page: null }) });
  assert.equal((await client.findNdr("correct"))?.awb, "correct");
  assert.equal(await client.findNdr("absent"), null);
});

test("lost write response retries with the same key and payload", async () => {
  const calls: RequestInit[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    calls.push(init!);
    if (calls.length === 1) throw new Error("connection lost after commit");
    return ok({ status: "scheduled" });
  };
  const client = new TmsClient("https://example.test", "test-key", { fetcher, limiter, pause });
  await client.write("AWB1", "reattempt", { date: "2026-12-23", slot: "morning" }, "action-1");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].headers, calls[1].headers);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal((calls[1].headers as Record<string, string>)["Idempotency-Key"], "action-1");
});

test("honors Retry-After for 429", async () => {
  const waits: number[] = [];
  let calls = 0;
  const fetcher: typeof fetch = async () => ++calls === 1
    ? new Response("", { status: 429, headers: { "Retry-After": "3" } }) : ok({});
  const client = new TmsClient("https://example.test", "test-key", {
    fetcher, limiter, pause: async ms => { waits.push(ms); }
  });
  await client.shipment("AWB1");
  assert.deepEqual(waits, [3000]);
});

test("retries 500 and stops on 400", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => new Response("", { status: ++calls === 1 ? 500 : 400 });
  const client = new TmsClient("https://example.test", "test-key", { fetcher, limiter, pause });
  await assert.rejects(client.shipment("AWB1"), TmsError);
  assert.equal(calls, 2);
});

test("writes require a key and pincodes require six digits", async () => {
  const client = new TmsClient("https://example.test", "test-key", { limiter });
  await assert.rejects(client.write("AWB1", "rto", { reason: "refused" }, ""), /idempotency/);
  await assert.rejects(client.pincode("12345"), /six digits/);
});

test("reads the pagination envelope", async () => {
  let url = "";
  const fetcher: typeof fetch = async input => {
    url = String(input);
    return ok({ data: [], page: 2, per_page: 50, total: 50, next_page: null });
  };
  const client = new TmsClient("https://example.test", "test-key", { fetcher, limiter });
  assert.equal((await client.page(2)).next_page, null);
  assert.match(url, /page=2/);
});

test("verified writes require matching shipment state for each action", async () => {
  const address = { line1: "Flat 1", landmark: "Park", city: "Pune", pincode: "411001" };
  const slot = { date: "2026-12-25", slot: "morning" };
  const fixtures = [
    ["reattempt", slot, { next_attempt: slot }],
    ["address", address, { address }],
    ["payment-mode", { mode: "prepaid" }, { payment_mode: "prepaid_pending" }],
    ["rto", { reason: "confirmed" }, { status: "rto_confirmed" }],
    ["opt-out", {}, { opted_out: true }]
  ] as const;
  for (const [kind, payload, expected] of fixtures) {
    let awb = "fixture";
    const client = new TmsClient("https://test.invalid", "fixture", { limiter, pause,
      fetcher: async (_, init) => ok(init?.method === "POST" ? {} : { awb, ...expected })
    });
    await client.writeVerified(awb, kind, payload, "stable");
    awb = "wrong";
    await assert.rejects(client.writeVerified("fixture", kind, payload, "stable"), /could not be verified/);
  }
});
