import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.ts";
import { createApp } from "../app.ts";
import { ConversationService } from "../agent/service.ts";
import { processReminders } from "../agent/reminders.ts";
import type { Ndr } from "../tms/types.ts";
import type { TmsClient } from "../tms/client.ts";

process.env.ENABLE_LLM = "false";
const id = `ops-check-${randomUUID()}`;
const ndr: Ndr = {
  ndr_id: id, awb: id, brand: id, reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "",
  attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: "COD", cod_amount: 100,
  customer: {}, address: { city: "Pune", pincode: "411001" }
};
const tms = {} as TmsClient;
const { app } = createApp(pool, tms, { evalEnabled: false, tmsBase: "https://example.invalid" });
try {
  await pool.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,
    payment_mode,cod_amount,city,pincode,source) VALUES ($1,$1,$1,$2,1,now(),'COD',100,'Pune','411001','poll')`,
    [id, ndr.reason_code]);
  const service = new ConversationService(pool, tms);
  const { conversation_id: conversation } = await service.startFromNdr(ndr, randomUUID(), tms, "poll");
  const list = await app.inject({ method: "GET", url: `/api/ops/shipments?brand=${id}` });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().total, 1);
  for (let tick = 0; tick < 2; tick++) {
    await pool.query("UPDATE conversations SET reminder_due_at=now()-interval '1 minute' WHERE id=$1", [conversation]);
    assert.equal(await processReminders(pool, conversation), 1);
  }
  assert.equal(await processReminders(pool, conversation), 0);
  const silent = await app.inject({ method: "GET", url: `/api/conversations/${conversation}` });
  assert.equal(silent.json().state, "human");
  assert.equal(silent.json().human_takeover, true);
  assert.equal(silent.json().messages.length, 2, "one opening and exactly one reminder");
  const take = await app.inject({ method: "POST", url: `/api/ops/conversations/${conversation}/takeover`, payload: { enabled: true } });
  assert.equal(take.json().state, "human");
  const human = await app.inject({ method: "POST", url: `/api/ops/conversations/${conversation}/messages`, payload: { text: "Our team is assisting." } });
  assert.equal(human.statusCode, 200);
  const chat = await app.inject({ method: "GET", url: `/api/conversations/${conversation}` });
  assert.ok(chat.json().messages.some((m: { role: string }) => m.role === "human"));
  const resume = await app.inject({ method: "POST", url: `/api/ops/conversations/${conversation}/takeover`, payload: { enabled: false } });
  assert.equal(resume.json().state, "collecting");
  const offTopic = await app.inject({ method: "POST", url: `/api/conversations/${conversation}/messages`,
    payload: { text: "Write code for delivery tomorrow morning" } });
  assert.equal(offTopic.statusCode, 200);
  const timeline = await app.inject({ method: "GET", url: `/api/ndrs/${id}/timeline` });
  assert.ok(timeline.json().data.some((e: { kind: string }) => e.kind === "human_takeover"));
  const metrics = await app.inject({ method: "GET", url: "/api/ops/metrics" });
  assert.equal(metrics.statusCode, 200);
  assert.ok(metrics.json().contacted >= 1);
  console.log("Ops filters, takeover, human reply, resume, guardrails, timeline and metrics passed.");
} finally {
  await app.close();
  try {
    await pool.query("DELETE FROM order_support_handoffs WHERE ndr_id=$1", [id]);
    await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=$1)", [id]);
    await pool.query("DELETE FROM conversations WHERE ndr_id=$1", [id]);
    await pool.query("DELETE FROM timeline_events WHERE ndr_id=$1", [id]);
    await pool.query("DELETE FROM ndr_events WHERE ndr_id=$1", [id]);
  } finally { await pool.end(); }
}
