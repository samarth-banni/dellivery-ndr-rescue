import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiReply } from "../src/agent/gemini-reply.ts";

test("Gemini ranks three reply candidates and returns the strongest safe wording", async () => {
  let request = "";
  const reply = createGeminiReply({ enabled: true, key: "test", fetcher: async (_url, init) => {
    request = String(init?.body);
    return new Response(JSON.stringify({ candidates: [
      { content: { parts: [{ text: "Please share a convenient delivery time." }] } },
      { content: { parts: [{ text: "Please tell me a convenient time." }] } },
      { content: { parts: [{ text: "We guarantee delivery tomorrow at 9." }] } }
    ] }));
  } })!;
  const result = await reply("Please tell us a convenient time for delivery.", "en", [
    { role: "user", text: "please ? tomorrow" }
  ]);
  assert.equal(result, "Please tell me a convenient time.");
  assert.match(request, /please \? tomorrow/);
  assert.equal(JSON.parse(request).generationConfig.candidateCount, 3);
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

test("ranked candidates without enough approved meaning fall back to the fixed reply", async () => {
  const reply = createGeminiReply({ enabled: true, key: "test", fetcher: async () => new Response(JSON.stringify({
    candidates: [
      { content: { parts: [{ text: "Here is a poem about your delivery." }] } },
      { content: { parts: [{ text: "Your package arrives tomorrow." }] } },
      { content: { parts: [{ text: "Please share a convenient delivery time and address." }] } }
    ]
  })) })!;
  const approved = "Please share a convenient delivery time.";
  assert.equal(await reply(approved, "en"), approved);
});
