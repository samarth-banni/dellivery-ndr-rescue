import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiLanguageVerifier } from "../src/agent/gemini-language.ts";
import { advanceAgent, startAgent } from "../src/agent/agent.ts";
import { detectLanguage, languageEvidence, shouldVerifyLanguage } from "../src/agent/language.ts";

test("language verification sends only fixed vocabulary and script indicators", async () => {
  let body = "";
  const fetcher: typeof fetch = async (_url, init) => {
    body = String(init?.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"language":"ta"}' }] } }] }));
  };
  const verify = createGeminiLanguageVerifier({ enabled: true, key: "test", fetcher })!;
  const input = "Enakku indha order vendaam, secretname 9876543210";
  assert.equal(await verify(input, "en"), "ta");
  for (const value of ["secretname", "9876543210", input]) assert.ok(!body.includes(value));
  assert.ok(languageEvidence(input).words.includes("enakku"));
});

test("verifier failure and unknown retain the local language", async () => {
  const context = {
    reason: "CUSTOMER_NOT_REACHABLE", city: "Pune", now: new Date(),
    checkPincode: async () => false
  };
  const initial = startAgent(context.reason).state;
  const result = await advanceAgent(initial, "Enakku order", {
    ...context, verifyLanguage: async () => { throw new Error("unavailable"); }
  });
  assert.equal(result.state.language, "ta");
  const unknown = createGeminiLanguageVerifier({
    enabled: true, key: "test",
    fetcher: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"language":"unknown"}' }] } }] }))
  })!;
  assert.equal(await unknown("hello", "en"), undefined);
  assert.equal(createGeminiLanguageVerifier({ enabled: false, key: "test" }), undefined);
});

test("verified language is used for replies and STOP bypasses verification", async () => {
  let calls = 0;
  const context = {
    reason: "CUSTOMER_NOT_REACHABLE", city: "Pune", now: new Date(),
    checkPincode: async () => false,
    verifyLanguage: async () => { calls++; return "ta" as const; }
  };
  const result = await advanceAgent(startAgent(context.reason).state, "Pincode vera pudhu", context);
  assert.equal(result.state.language, "ta");
  assert.equal(calls, 1);
  const stopped = await advanceAgent(result.state, "STOP", context);
  assert.equal(stopped.state.phase, "opted_out");
  assert.equal(calls, 1);
});

test("clear language signals stay local while ambiguous signals use Gemini", async () => {
  for (const text of [
    "Please deliver tomorrow evening",
    "कल सुबह भेज दीजिए",
    "நாளை மாலை வீட்டில் இருப்பேன்",
    "Kal shaam ghar pe aana",
    "Enakku indha parcel vendam",
    "Yes"
  ]) {
    assert.equal(shouldVerifyLanguage(text, detectLanguage(text, "en")), false, text);
  }
  for (const text of ["Pincode vera pudhu", "Delivery wala dusri gali mein gaya tha", "Enakku order"]) {
    assert.equal(shouldVerifyLanguage(text, detectLanguage(text, "en")), true, text);
  }
  let calls = 0;
  const context = {
    reason: "CUSTOMER_NOT_REACHABLE", city: "Pune", now: new Date(),
    checkPincode: async () => false,
    verifyLanguage: async () => { calls++; return "ta" as const; }
  };
  const first = await advanceAgent(startAgent(context.reason).state, "Please deliver tomorrow evening", context);
  assert.equal(calls, 0);
  const second = await advanceAgent(first.state, "Pincode vera pudhu", context);
  assert.equal(calls, 1);
  assert.equal(second.state.language, "ta");
});
