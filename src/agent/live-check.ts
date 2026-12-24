import assert from "node:assert/strict";
import { config } from "../config.ts";
import { TmsClient } from "../tms/client.ts";
import { allowedDate, istDate } from "./extract.ts";
import { pool } from "../db/pool.ts";
import { processReminders } from "./reminders.ts";

// Requires the local API with ENABLE_EVAL_HOOKS=true. Creates an isolated tenant.
const tenantResponse = await fetch(new URL("/v1/sandbox/tenants", config.TMS_BASE_URL), {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Agent end-to-end verification" }), signal: AbortSignal.timeout(30000)
});
assert.ok(tenantResponse.ok, `Tenant creation returned ${tenantResponse.status}`);
const { api_key: key } = await tenantResponse.json() as { api_key: string };
assert.ok(key);
const tms = new TmsClient(config.TMS_BASE_URL, key);
const page = await tms.page();
const cases = [
  { reason: "CUSTOMER_NOT_REACHABLE", text: "", kind: "reattempt" },
  { reason: "ADDRESS_ISSUE", text: "House 14, Green Street, near Station, pincode 560038", kind: "address" },
  { reason: "COD_NOT_READY", text: "Can I pay online?", kind: "prepaid" },
  { reason: "CUSTOMER_REFUSED", text: "I never ordered this. Cancel it.", kind: "rto" },
  { reason: "FUTURE_DELIVERY_REQUESTED", text: "STOP", kind: "opt-out" }
];
const now = new Date();
const date = [0, 1, 2, 3].map(offset => istDate(now, offset)).find(d => allowedDate(d, now))!;
cases[0].text = `${date} morning please`;
async function post(path: string, body: unknown) {
  const response = await fetch(`http://127.0.0.1:${config.PORT}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000)
  });
  assert.ok(response.ok, `Local API returned HTTP ${response.status} for ${path.replace(/[a-f0-9-]{36}/g, "[id]")}`);
  return await response.json() as { conversation_id: string; messages: { text: string }[] };
}
for (const item of cases) {
  const ndr = page.data.find(row => row.reason_code === item.reason);
  assert.ok(ndr, `Missing sample reason ${item.reason}`);
  const before = await tms.shipment(ndr.awb) as { timeline: unknown[] };
  const start = await post("/api/eval/conversations", { awb: ndr.awb, tms_api_key: key });
  const path = `/api/eval/conversations/${start.conversation_id}/messages`;
  const proposal = await post(path, { text: item.text });
  assert.ok(proposal.messages.length);
  if (item.kind === "reattempt") {
    const second = await post("/api/eval/conversations", { awb: ndr.awb, tms_api_key: key });
    const secondPath = `/api/eval/conversations/${second.conversation_id}/messages`;
    await post(secondPath, { text: item.text });
    await Promise.all([post(path, { text: "Yes, correct" }), post(secondPath, { text: "Yes, correct" })]);
  } else if (item.kind !== "opt-out") {
    await post(path, { text: "Yes, correct" });
  }
  const after = await tms.shipment(ndr.awb) as { timeline: unknown[]; next_attempt?: { date: string; slot: string };
    address: { line1: string; landmark: string; pincode: string }; payment_mode: string; status: string; opted_out: boolean };
  assert.equal(after.timeline.length, before.timeline.length + 1, `${item.kind} should add one TMS entry`);
  if (item.kind === "reattempt") {
    assert.equal(after.next_attempt?.date, date);
    assert.equal(after.next_attempt?.slot, "morning");
  }
  if (item.kind === "address") {
    assert.equal(after.address.line1, "House 14, Green Street");
    assert.equal(after.address.landmark, "Station");
    assert.equal(after.address.pincode, "560038");
  }
  if (item.kind === "prepaid") assert.equal(after.payment_mode.toLowerCase(), "prepaid_pending");
  if (item.kind === "rto") assert.match(after.status, /rto|return/i);
  if (item.kind === "opt-out") {
    assert.equal(after.opted_out, true);
    assert.deepEqual((await post(path, { text: "Hello" })).messages, []);
  }
  console.log(`${item.kind}: passed`);
}
try {
  const ndr = page.data.find(row => row.reason_code === "CUSTOMER_NOT_REACHABLE")!;
  const start = await post("/api/eval/conversations", { awb: ndr.awb, tms_api_key: key });
  const id = start.conversation_id;
  await pool.query("UPDATE conversations SET reminder_due_at=now()-interval '1 minute' WHERE id=$1", [id]);
  assert.equal(await processReminders(pool, id), 1);
  await pool.query("UPDATE conversations SET reminder_due_at=now()-interval '1 minute' WHERE id=$1", [id]);
  assert.equal(await processReminders(pool, id), 1);
  const result = await pool.query(`SELECT state,context,
    (SELECT count(*)::int FROM messages WHERE conversation_id=$1 AND role='agent') AS messages
    FROM conversations WHERE id=$1`, [id]);
  assert.equal(result.rows[0].state, "human");
  assert.equal(result.rows[0].context.outcome, "no_reply");
  assert.equal(result.rows[0].messages, 2);
  console.log("one reminder then escalation: passed");
} finally { await pool.end(); }
