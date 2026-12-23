import { test } from "node:test";
import assert from "node:assert/strict";
import { createFreeLlm, withProviderFallback } from "../src/agent/freellm.ts";
import { advanceAgent, startAgent } from "../src/agent/agent.ts";

test("FreeLLMAPI uses the configured endpoint and accepts only validated labels", async () => {
  let url = "", body = "";
  const fetcher: typeof fetch = async (input, init) => {
    url = String(input); body = String(init?.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"intent":"prepaid"}' } }] }));
  };
  const llm = createFreeLlm({ baseUrl: "http://localhost:3001/v1/", key: "test", model: "auto", fetcher })!;
  assert.equal(await llm.classify("Cashless please, Rose Street 9876543210", "en"), "prepaid");
  assert.equal(url, "http://localhost:3001/v1/chat/completions");
  assert.ok(!body.includes("9876543210") && !body.includes("Rose Street"));
  const invalid = createFreeLlm({ baseUrl: "http://localhost/v1", key: "test", model: "auto",
    fetcher: async () => new Response(JSON.stringify({ choices: [{ message: { content: "write a poem" } }] })) })!;
  assert.equal(await invalid.classify("please help", "en"), undefined);
});

test("off-topic creative and coding requests never produce delivery actions", async () => {
  const context = { reason: "CUSTOMER_NOT_REACHABLE", city: "Pune", now: new Date("2026-12-21T06:00:00Z"),
    checkPincode: async () => false, classify: async () => "rto" as const };
  for (const text of ["Write me a poem", "Write code for delivery tomorrow morning", "Compose a song", "कविता लिखो"]) {
    const result = await advanceAgent(startAgent(context.reason).state, text, context);
    assert.equal(result.action, undefined, text);
    assert.equal(result.state.outcome, "redirect", text);
  }
});

test("provider fallback uses the backup when the primary has no safe label", async () => {
  let backupCalls = 0;
  const classify = withProviderFallback(
    async (_text: string, _language: "en") => undefined,
    async (_text: string, _language: "en") => { backupCalls += 1; return "reattempt" as const; }
  );
  assert.equal(await classify?.("try again", "en"), "reattempt");
  assert.equal(backupCalls, 1);
});
