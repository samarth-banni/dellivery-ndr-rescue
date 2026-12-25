import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.ts";
import { createApp } from "../app.ts";
import { ConversationService } from "./service.ts";
import type { Ndr } from "../tms/types.ts";
import type { TmsClient } from "../tms/client.ts";
import { allowedDate, istDate } from "./extract.ts";

// Exercises the local database and HTTP routes with a synthetic shipment.
process.env.ENABLE_LLM = "false";
const id = `handoff-check-${randomUUID()}`;
const testKey = randomUUID();
const ndr: Ndr = {
  ndr_id: id, awb: id, brand: "Test", reason_code: "CUSTOMER_NOT_REACHABLE",
  courier_remark: "", attempt_no: 1, attempted_at: new Date().toISOString(),
  payment_mode: "COD", cod_amount: 100, customer: { phone: "0000000000" }, address: { city: "Pune", pincode: "411001" }
};
const ids = [id, `${id}-second`];
const tms = { shipment: async () => ({status:"ndr"}), writeVerified: async () => ({}) } as unknown as TmsClient;
const { app } = createApp(pool, tms, { evalEnabled: false, tmsBase: "https://example.invalid" });
try {
  await pool.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,
    payment_mode,cod_amount,city,pincode,source) VALUES ($1,$1,'Test',$2,1,now(),'COD',100,'Pune','411001','poll')`,
    [id, ndr.reason_code]);
  const service = new ConversationService(pool, tms);
  const start = await service.startFromNdr(ndr, testKey, tms, "poll");
  const conversation = start.conversation_id;
  const result = await app.inject({ method: "POST", url: `/api/conversations/${conversation}/messages`,
    payload: { text: "My order arrived damaged" } });
  assert.equal(result.statusCode, 200);
  assert.match(result.json().messages[0].text, /team/i);
  const list = await app.inject({ method: "GET", url: "/api/handoffs?status=open" });
  assert.equal(list.statusCode, 200);
  const handoff = list.json().data.find((row: { ndr_id: string }) => row.ndr_id === id);
  assert.ok(handoff);
  assert.equal(handoff.category, "damaged_item");
  const detail = await app.inject({ method: "GET", url: `/api/handoffs/${handoff.id}` });
  assert.ok(detail.json().messages.some((row: { text: string }) => row.text === "My order arrived damaged"));
  const date = [0, 1, 2, 3].map(offset => istDate(new Date(), offset))
    .find(day => allowedDate(day, new Date()))!;
  const followup = await app.inject({ method: "POST", url: `/api/conversations/${conversation}/messages`,
    payload: { text: `${date} morning please` } });
  assert.match(followup.json().messages[0].text, /schedule/i);
  await app.inject({ method: "POST", url: `/api/conversations/${conversation}/messages`,
    payload: { text: "Please send my invoice" } });
  const events = await pool.query("SELECT count(*)::int AS count FROM timeline_events WHERE ndr_id=$1 AND kind='order_support_handoff'", [id]);
  assert.equal(events.rows[0].count, 2);
  const resolved = await app.inject({ method: "POST", url: `/api/handoffs/${handoff.id}/resolve` });
  assert.equal(resolved.statusCode, 200, resolved.body);
  assert.equal(resolved.json().status, "resolved");
  const second = { ...ndr, ndr_id: ids[1], awb: ids[1] };
  await pool.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,
    payment_mode,cod_amount,city,pincode,source) VALUES ($1,$1,'Test',$2,1,now(),'COD',100,'Pune','411001','poll')`,
    [ids[1], ndr.reason_code]);
  const other = await service.startFromNdr(second, testKey, tms, "poll");
  await app.inject({ method: "POST", url: `/api/conversations/${other.conversation_id}/messages`,
    payload: { text: "They sent the wrong item" } });
  const stopped = await app.inject({ method: "POST", url: `/api/conversations/${other.conversation_id}/messages`,
    payload: { text: "STOP" } });
  assert.equal(stopped.statusCode, 200);
  const cancelled = await pool.query("SELECT status FROM order_support_handoffs WHERE ndr_id=$1", [ids[1]]);
  assert.equal(cancelled.rows[0].status, "cancelled");
  console.log("Non-blocking order logging, delivery continuation, resolution and opt-out cancellation passed.");
} finally {
  await app.close();
  try {
    await pool.query("DELETE FROM order_support_handoffs WHERE ndr_id=ANY($1)", [ids]);
    await pool.query("DELETE FROM write_attempts WHERE action_id IN (SELECT id FROM action_intents WHERE ndr_id=ANY($1))", [ids]);
    await pool.query("DELETE FROM action_intents WHERE ndr_id=ANY($1)", [ids]);
    await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=ANY($1))", [ids]);
    const contacts = await pool.query("SELECT contact_ref FROM conversations WHERE ndr_id=ANY($1)", [ids]);
    await pool.query("DELETE FROM conversations WHERE ndr_id=ANY($1)", [ids]);
    await pool.query("DELETE FROM opt_outs WHERE contact_ref=ANY($1)", [contacts.rows.map(row => row.contact_ref)]);
    await pool.query("DELETE FROM timeline_events WHERE ndr_id=ANY($1)", [ids]);
    await pool.query("DELETE FROM ndr_events WHERE ndr_id=ANY($1)", [ids]);
  } finally { await pool.end(); }
}
