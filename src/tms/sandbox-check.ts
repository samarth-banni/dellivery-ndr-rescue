import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { TmsClient } from "./client.ts";

// This command creates an isolated sandbox tenant and changes only its shipment.
const response = await fetch(new URL("/v1/sandbox/tenants", config.TMS_BASE_URL), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Local write verification" }),
  signal: AbortSignal.timeout(30000)
});
if (!response.ok) throw new Error(`Sandbox tenant creation failed: HTTP ${response.status}`);
const tenant = await response.json() as { api_key: string };
if (!tenant.api_key) throw new Error("Sandbox tenant did not return a key");

let simulatedLoss = false;
const fetcher: typeof fetch = async (input, init) => {
  const result = await fetch(input, init);
  if (!simulatedLoss && init?.method === "POST" && result.ok) {
    simulatedLoss = true;
    await result.text();
    throw new Error("Simulated response loss after successful sandbox write");
  }
  return result;
};
const client = new TmsClient(config.TMS_BASE_URL, tenant.api_key, { fetcher });
let page: number | null = 1;
let awb: string | undefined;
while (page !== null && !awb) {
  const result = await client.page(page);
  awb = result.data.find(item => item.reason_code === "CUSTOMER_NOT_REACHABLE")?.awb;
  page = result.next_page;
}
if (!awb) throw new Error("No suitable NDR found in sandbox");

const istToday = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
}).formatToParts(new Date());
const part = (type: string) => istToday.find(item => item.type === type)!.value;
const date = new Date(`${part("year")}-${part("month")}-${part("day")}T12:00:00Z`);
date.setUTCDate(date.getUTCDate() + 1);
if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
const key = `smoke-${randomUUID()}`;
const before = await client.shipment(awb) as Record<string, unknown>;
assert.ok(Array.isArray(before.timeline), "Shipment must expose a timeline");
await client.write(awb, "reattempt", {
  date: date.toISOString().slice(0, 10), slot: "morning", note: "Sandbox idempotency check"
}, key);
const shipment = await client.shipment(awb) as Record<string, unknown>;
const timeline = Array.isArray(shipment.timeline) ? shipment.timeline : [];
assert.ok(simulatedLoss, "Expected the successful response to be discarded");
assert.equal(timeline.length, before.timeline.length + 1, "Retry must add exactly one timeline entry");
assert.ok(shipment.next_attempt, "Expected a scheduled attempt");
process.stdout.write(JSON.stringify({
  writeRetriedAfterSimulatedLoss: simulatedLoss,
  shipmentFields: Object.keys(shipment),
  timelineEntries: timeline.length
}, null, 2) + "\n");
