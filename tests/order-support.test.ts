import { test } from "node:test";
import assert from "node:assert/strict";
import { orderSupportCategory } from "../src/agent/order-support.ts";
import { advanceAgent, startAgent } from "../src/agent/agent.ts";

const context = {
  reason: "CUSTOMER_NOT_REACHABLE", city: "Pune", now: new Date("2026-12-21T06:00:00Z"),
  checkPincode: async () => false
};

test("unrelated messages get the scope reply without a support ticket or shipment action", async () => {
  for (const phase of ["collecting", "resolved"] as const) {
    for (const text of ["write a letter to my girlfriend", "what is photosynthesis?", "write a letter for tomorrow morning"]) {
      const turn = await advanceAgent({ language: "en", phase }, text, context);
      assert.match(turn.text, /only help with delivery/);
      assert.equal(turn.state.phase, phase);
      assert.equal(turn.action, undefined);
      assert.equal(turn.handoff, undefined);
    }
  }
});

test("order issues are logged without pausing the delivery flow", async () => {
  for (const [text, category] of [
    ["My order arrived damaged", "damaged_item"],
    ["They sent the wrong item", "wrong_item"],
    ["One item is missing from my order", "missing_item"],
    ["Please send my invoice", "billing"],
    ["I want a refund for my order", "refund"],
    ["I have a question about my order", "order_query"],
    ["Mera product broken hai", "damaged_item"],
    ["मुझे गलत सामान मिला", "wrong_item"],
    ["எனக்கு தவறான பொருள் வந்தது", "wrong_item"]
  ] as const) {
    assert.equal(orderSupportCategory(text), category, text);
    const result = await advanceAgent(startAgent(context.reason).state, text, context);
    assert.equal(result.handoff, category, text);
    assert.equal(result.state.phase, "collecting");
    assert.equal(result.action, undefined);
    assert.ok(result.text);
  }
});

test("delivery, unrelated questions and discount requests do not enter order support", async () => {
  for (const text of [
    "My order has not been delivered",
    "I have an issue with my order delivery",
    "Please replace the delivery address",
    "What is the weather today?",
    "Give me a discount",
    "Can I pay online?"
  ]) assert.equal(orderSupportCategory(text), undefined, text);
  const handoff = await advanceAgent(startAgent(context.reason).state, "My item is broken", context);
  const later = await advanceAgent(handoff.state, "Tomorrow morning please", context);
  assert.equal(later.state.phase, "confirming");
  assert.equal(later.state.pending?.kind, "reattempt");
  const stop = await advanceAgent(handoff.state, "STOP", context);
  assert.equal(stop.action?.kind, "opt-out");
});
