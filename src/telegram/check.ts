import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.ts";
import { createApp } from "../app.ts";
import { ConversationService } from "../agent/service.ts";
import type { Ndr } from "../tms/types.ts";
import type { TmsClient } from "../tms/client.ts";

process.env.ENABLE_LLM = "false";
const id = `telegram-check-${randomUUID()}`;
const chatId = "9000000001";
const updateIds = [900000001, 900000002, 900000003, 900000004];
const ndr: Ndr = {
  ndr_id: id, awb: id, brand: "Telegram check", reason_code: "CUSTOMER_NOT_REACHABLE",
  courier_remark: "", attempt_no: 1, attempted_at: new Date().toISOString(),
  payment_mode: "COD", cod_amount: 100, customer: {}, address: { city: "Pune", pincode: "411001" }
};
let failuresRemaining = 0;
const sent: Array<{ chat_id: string; text: string }> = [];
const telegramFetcher: typeof fetch = async (_input, init) => {
  if (failuresRemaining > 0) {
    failuresRemaining--;
    return new Response(JSON.stringify({ ok: false }), { status: 500 });
  }
  const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string };
  sent.push(body);
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
};
const tms = {} as TmsClient;
const telegram = { token: "test-token", username: "dellivery_test_bot", webhookSecret: "test-webhook-secret" };
const { app } = createApp(pool, tms, {
  evalEnabled: false, tmsBase: "https://example.invalid", telegram, telegramFetcher
});

try {
  await pool.query(`INSERT INTO ndr_events(ndr_id,awb,brand,reason_code,attempt_no,attempted_at,
    payment_mode,cod_amount,city,pincode,source) VALUES ($1,$1,'Telegram check','CUSTOMER_NOT_REACHABLE',1,
    now(),'COD',100,'Pune','411001','poll')`, [id]);
  const service = new ConversationService(pool, tms);
  const { conversation_id: conversationId } = await service.startFromNdr(ndr, "test-key", tms, "poll");
  assert.equal((await app.inject({ method: "GET", url: "/api/telegram/status" })).json().enabled, true);
  const unauthorized = await app.inject({ method: "POST", url: "/api/telegram/webhook", payload: { update_id: updateIds[0] } });
  assert.equal(unauthorized.statusCode, 401);

  const linkResponse = await app.inject({ method: "POST", url: `/api/ops/conversations/${conversationId}/telegram-link` });
  assert.equal(linkResponse.statusCode, 200, linkResponse.body);
  const link = linkResponse.json() as { url: string };
  const token = new URL(link.url).searchParams.get("start");
  assert.ok(token);
  const headers = { "x-telegram-bot-api-secret-token": telegram.webhookSecret };
  const startUpdate = { update_id: updateIds[0], message: { text: `/start ${token}`, chat: { id: Number(chatId) } } };
  const started = await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: startUpdate });
  assert.equal(started.statusCode, 200);
  assert.match(sent.at(-1)?.text ?? "", /couldn’t complete your delivery/i);
  const sentAfterStart = sent.length;
  await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: startUpdate });
  assert.equal(sent.length, sentAfterStart, "a repeated Telegram update must not send twice");
  await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: {
    update_id: updateIds[3], message: { text: `/start ${token}`, chat: { id: 9000000002 } }
  } });
  const links = await pool.query("SELECT count(*)::int AS count FROM telegram_chats WHERE conversation_id=$1", [conversationId]);
  assert.equal(links.rows[0].count, 1, "a used link cannot bind another Telegram chat");

  const hello = await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: {
    update_id: updateIds[1], message: { text: "hi", chat: { id: Number(chatId) } }
  } });
  assert.equal(hello.statusCode, 200);
  assert.equal(sent.at(-1)?.text, "👋");
  const actions = await pool.query("SELECT count(*)::int AS count FROM action_intents WHERE ndr_id=$1", [id]);
  assert.equal(actions.rows[0].count, 0, "a greeting must not create a TMS action");

  failuresRemaining = 3;
  const delayed = { update_id: updateIds[2], message: { text: "thank you", chat: { id: Number(chatId) } } };
  const firstDelivery = await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: delayed });
  assert.equal(firstDelivery.statusCode, 503);
  failuresRemaining = 0;
  const retry = await app.inject({ method: "POST", url: "/api/telegram/webhook", headers, payload: delayed });
  assert.equal(retry.statusCode, 200);
  assert.match(sent.at(-1)?.text ?? "", /You’re welcome/);
  const customerTurns = await pool.query("SELECT count(*)::int AS count FROM messages WHERE conversation_id=$1 AND role='customer'", [conversationId]);
  assert.equal(customerTurns.rows[0].count, 2, "a delivery retry must not process the customer turn twice");
  console.log("Telegram link, webhook secret, update dedupe, safe reply and retryable delivery passed.");
} finally {
  await app.close();
  try {
    await pool.query("DELETE FROM telegram_updates WHERE chat_id=ANY($1) OR update_id=ANY($2)", [[chatId, "9000000002"], updateIds]);
    await pool.query("DELETE FROM telegram_links WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=$1)", [id]);
    await pool.query("DELETE FROM telegram_chats WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=$1)", [id]);
    await pool.query("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE ndr_id=$1)", [id]);
    await pool.query("DELETE FROM conversations WHERE ndr_id=$1", [id]);
    await pool.query("DELETE FROM timeline_events WHERE ndr_id=$1", [id]);
    await pool.query("DELETE FROM ndr_events WHERE ndr_id=$1", [id]);
  } finally { await pool.end(); }
}
