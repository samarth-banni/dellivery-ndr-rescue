import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceAgent, startAgent } from "../src/agent/agent.ts";
import { readPolicies } from "../src/agent/brand-policy.ts";

const policies = readPolicies(JSON.stringify({ Test: { tone: "formal", languages: ["hi"], actions: ["reattempt"] } }));
const context = { reason: "COD_NOT_READY", city: "Pune", now: new Date("2026-12-21T06:00:00Z"),
  checkPincode: async () => true, policy: policies.get("Test") };
const initial = startAgent(context.reason).state;

test("brand greeting uses the fallback language and formal tone", async () => {
  const turn = await advanceAgent(initial, "hello", context);
  assert.match(turn.text, /^नमस्कार/);
  assert.equal(turn.state.language, "hi");
});

test("brand action restrictions apply to both new and previously offered proposals", async () => {
  const denied = await advanceAgent(initial, "payment link please", context);
  const earlier = await advanceAgent(initial, "payment link please", { ...context, policy: undefined });
  assert.equal(earlier.state.pending?.kind, "payment-mode");
  const confirmed = await advanceAgent(earlier.state, "yes", context);
  for (const turn of [denied, confirmed]) {
    assert.equal(turn.action, undefined);
    assert.equal(turn.state.pending, undefined);
    assert.ok(turn.handoff);
  }
  const allowed = await advanceAgent(initial, "tomorrow morning", context);
  assert.equal((await advanceAgent(allowed.state, "yes", context)).action?.kind, "reattempt");
  assert.equal((await advanceAgent(allowed.state, "STOP", context)).action?.kind, "opt-out");
});

test("invalid brand configuration fails during startup", () => {
  assert.throws(() => readPolicies('{"Brand":{"languages":[],"actions":[]}}'), /BRAND_POLICIES_JSON/);
});
