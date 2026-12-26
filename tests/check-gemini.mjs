import assert from "node:assert/strict";
import { createGeminiClassifier } from "../src/agent/gemini.ts";
import { createGeminiLanguageVerifier } from "../src/agent/gemini-language.ts";
import { createGeminiReply } from "../src/agent/gemini-reply.ts";

const approved = "Please tell us a convenient time for delivery.";
const checks = [
  ["intent", createGeminiClassifier, "Please stop contacting me", "opt_out", undefined],
  ["language", createGeminiLanguageVerifier, "Please deliver my order tomorrow morning", "en", undefined],
  ["reply", createGeminiReply, approved, undefined, approved]
];

for (const [name, create, input, , fallback] of checks) {
  assert.equal(create({ enabled: false, key: "test" }), undefined);
  assert.equal(create({ enabled: true, key: "" }), undefined);
  for (const simulate of [
    () => { throw new DOMException("Timed out", "TimeoutError"); },
    () => new Response(null, { status: 429 }),
    () => new Response(null, { status: 503 }),
    () => Response.json({ candidates: [{ content: { parts: [{ text: "invalid JSON" }] } }] })
  ]) {
    let calls = 0;
    const run = create({ enabled: true, key: "test", fetcher: async () => {
      calls++;
      return simulate();
    } });
    assert.equal(await run(input, "en"), fallback);
    assert.equal(calls, 1);
  }
  console.log("PASS offline", name, "disabled, missing key, timeout, 429, 503, malformed output");
}

if (process.argv.includes("--live")) {
  const { ENABLE_LLM, ENABLE_GEMINI_LANGUAGE_VERIFY, GEMINI_API_KEY: key, GEMINI_MODEL } = process.env;
  if (!key || ENABLE_LLM !== "true" || ENABLE_GEMINI_LANGUAGE_VERIFY === "false") {
    console.error("Set GEMINI_API_KEY, ENABLE_LLM=true and ENABLE_GEMINI_LANGUAGE_VERIFY=true for all three checks.");
    process.exit(1);
  }
  for (const [name, create, input, expected] of checks) {
    let status = "no HTTP response";
    const run = create({ enabled: true, key, model: GEMINI_MODEL || undefined,
      fetcher: async (...args) => {
        const response = await fetch(...args);
        status = response.status;
        return response;
      }
    });
    const result = await run(input, "en");
    const passed = status === 200 && (name === "reply" ? Boolean(result) && result !== approved : result === expected);
    const detail = name === "reply" ? (passed ? "accepted rewrite" : "approved reply unchanged") : result ?? "no prediction";
    console.log(passed ? "PASS" : "CHECK", "live", name, status, detail);
    if (!passed) process.exitCode = 1;
  }
}
