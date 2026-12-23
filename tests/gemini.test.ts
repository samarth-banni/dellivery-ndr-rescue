import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiClassifier, maskedIntentText } from "../src/agent/gemini.ts";
import { advanceAgent, startAgent } from "../src/agent/agent.ts";

test("only fixed vocabulary reaches the optional model", async () => {
  let body = "";
  const fetcher: typeof fetch = async (_url, init) => {
    body = String(init?.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"intent":"prepaid"}' }] } }] }));
  };
  const classify = createGeminiClassifier({ enabled: true, key: "test", fetcher })!;
  const input = "Please pay online. My address is 12 Rose Street, phone 9876543210";
  assert.equal(await classify(input, "en"), "prepaid");
  const prompt = JSON.parse(body).contents[0].parts[0].text as string;
  for (const privateValue of ["rose", "street", "9876543210", "12", "address"]) {
    assert.ok(!prompt.toLowerCase().includes(privateValue));
  }
  assert.ok(!maskedIntentText(input).includes("9876543210"));
});

test("provider failure falls back and disabled mode makes no calls", async () => {
  const fetcher: typeof fetch = async () => { throw new Error("unavailable"); };
  assert.equal(createGeminiClassifier({ enabled: false, key: "test", fetcher }), undefined);
  const classify = createGeminiClassifier({ enabled: true, key: "test", fetcher })!;
  assert.equal(await classify("please help", "en"), undefined);
});

test("a model hint can propose a change and never directly writes", async () => {
  const result = await advanceAgent(startAgent("COD_NOT_READY").state, "Cashless instead please", {
    reason: "COD_NOT_READY", city: "Pune", now: new Date(),
    checkPincode: async () => false, classify: async () => "prepaid"
  });
  assert.equal(result.state.phase, "confirming");
  assert.equal(result.action, undefined);
});
