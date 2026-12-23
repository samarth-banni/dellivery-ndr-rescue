import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiReply } from "../src/agent/gemini-reply.ts";

test("Gemini reply uses bounded supplied context and returns only short safe wording", async () => {
  let request = "";
  const reply = createGeminiReply({ enabled: true, key: "test", fetcher: async (_url, init) => {
    request = String(init?.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Please share a convenient delivery time." }] } }] }));
  } })!;
  const result = await reply("Please tell us a convenient time for delivery.", "en", [
    { role: "user", text: "please ? tomorrow" }
  ]);
  assert.equal(result, "Please share a convenient delivery time.");
  assert.match(request, /please \? tomorrow/);
});

test("Gemini reply falls back on PII-bearing details and unsafe model output", async () => {
  let calls = 0;
  const reply = createGeminiReply({ enabled: true, key: "test", fetcher: async () => {
    calls += 1;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "We promise a refund immediately." }] } }] }));
  } })!;
  assert.equal(await reply("We will retry delivery on 2026-12-24.", "en"), "We will retry delivery on 2026-12-24.");
  assert.equal(await reply("We will contact the delivery team.", "en"), "We will contact the delivery team.");
  assert.equal(calls, 1);
});
