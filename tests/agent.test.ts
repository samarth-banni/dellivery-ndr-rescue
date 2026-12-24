import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceAgent, finishAction, startAgent } from "../src/agent/agent.ts";
import { allowedDate, istDate } from "../src/agent/extract.ts";
import { say } from "../src/agent/language.ts";
import type { AgentContext } from "../src/agent/types.ts";

const now = new Date("2026-12-21T06:00:00Z"); // Monday, IST

test("social check-ins across languages preserve the shipment state", async () => {
  const ctx = context("CUSTOMER_NOT_REACHABLE");
  const initial = startAgent(ctx.reason).state;
  const pending = (await advanceAgent(initial, "tomorrow morning", ctx)).state;
  for (const state of [initial, pending, { ...initial, phase: "resolved" as const }]) {
    for (const [text, language] of [["how are u","en"],["Hey, how r u doing?","en"],["hru 😊","en"],
      ["How’s it going?","en"],["aap kaise ho","hinglish"],["आप कैसे हैं?","hi"],
      ["நீங்க எப்படி இருக்கீங்க?","ta"],["eppadi irukkinga","ta"]] as const) {
      const turn = await advanceAgent(state, text, ctx);
      assert.equal(turn.text, say(language, "checkIn"), text);
      assert.deepEqual(turn.state, { ...state, language });
      assert.equal(turn.action, undefined);
      assert.equal(turn.handoff, undefined);
    }
  }
  const mixed = await advanceAgent(initial, "Hey, how are you? Please deliver tomorrow morning", ctx);
  assert.equal(mixed.state.pending?.kind, "reattempt");
});

test("the assistant introduces itself without reopening or confirming a shipment", async () => {
  const ctx = context("CUSTOMER_NOT_REACHABLE");
  const proposal = await advanceAgent(startAgent(ctx.reason).state, "tomorrow morning", ctx);
  for (const state of [proposal.state, { ...proposal.state, pending: undefined, phase: "resolved" as const }]) {
    for (const text of ["who are u", "Who am I speaking to?", "what can you help me with?"]) {
      const turn = await advanceAgent(state, text, ctx);
      assert.match(turn.text, /Dellivery Assist/);
      assert.equal(turn.action, undefined);
      assert.equal(turn.handoff, undefined);
      assert.deepEqual(turn.state, state);
    }
  }
});

test("coding requests receive a scope reply even after resolution", async () => {
  for (const phase of ["collecting", "resolved"] as const) {
    const turn = await advanceAgent({ phase, language: "en", outcome: phase === "resolved" ? "reattempt" : undefined },
      "complete the code of binary search", context("CUSTOMER_NOT_REACHABLE"));
    assert.equal(turn.text, say("en", "redirect"));
    assert.equal(turn.state.phase, phase);
    assert.equal(turn.state.outcome, phase === "resolved" ? "reattempt" : "redirect");
    assert.equal(turn.action, undefined);
    assert.equal(turn.handoff, undefined);
  }
});
const context = (reason: string): AgentContext => ({
  reason, city: "Pune", now, checkPincode: async pin => pin === "411001"
});

test("a second greeting gives the shipment-specific prompt after the neutral opening", async () => {
  for (const [reason, key] of [["COD_NOT_READY","cod"], ["ADDRESS_ISSUE","address"],
    ["FUTURE_DELIVERY_REQUESTED","future"], ["CUSTOMER_REFUSED","refused"],
    ["CUSTOMER_NOT_REACHABLE","unreachable"]] as const) {
    const first = await advanceAgent(startAgent(reason).state, "வணக்கம்", context(reason));
    const second = await advanceAgent(first.state, "வணக்கம்", context(reason));
    assert.equal(second.text, say("ta", key));
    assert.equal(second.action, undefined);
  }
});

test("Roman Tamil chooses and confirms a slot, and rejects a negated slot", async () => {
  const ctx = context("CUSTOMER_NOT_REACHABLE");
  const initial = startAgent(ctx.reason).state;
  const proposal = await advanceAgent(initial, "naalaikku maalai vaanga", ctx);
  const confirmed = await advanceAgent(proposal.state, "seri", ctx);
  assert.equal(confirmed.state.language, "ta");
  assert.deepEqual(confirmed.action, { kind: "reattempt", date: "2026-12-22", slot: "evening", dayOffset: 1 });
  const rejected = await advanceAgent(initial, "naalaikku maalai vendaam", ctx);
  assert.equal(rejected.state.pending, undefined);
});

test("declining prepaid or cancellation cannot be confirmed as an action", async () => {
  const ctx = context("COD_NOT_READY");
  for (const text of ["don't cancel it", "not prepaid please", "do not want to pay online"]) {
    const first = await advanceAgent(startAgent(ctx.reason).state, text, ctx);
    assert.equal(first.state.pending, undefined);
    assert.equal((await advanceAgent(first.state, "yes", ctx)).action, undefined);
  }
});

test("a landmark and pin may arrive separately after a customer corrects another failure reason", async () => {
  const ctx = context("CUSTOMER_NOT_REACHABLE");
  let state = startAgent(ctx.reason).state;
  for (const text of ["House 4, Oak Street", "near West Gate", "411001"]) {
    const turn = await advanceAgent(state, text, ctx);
    assert.equal(turn.action, undefined);
    state = turn.state;
  }
  assert.deepEqual((await advanceAgent(state, "yes", ctx)).action, {
    kind: "address", line1: "House 4, Oak Street", landmark: "West Gate", pincode: "411001", city: "Pune"
  });
});

test("schedule requires confirmation and uses IST dates", async () => {
  const initial = startAgent("CUSTOMER_NOT_REACHABLE", "en").state;
  const proposal = await advanceAgent(initial, "Kal subah aa jana", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(proposal.state.language, "hinglish");
  assert.equal(proposal.action, undefined);
  assert.equal(proposal.state.phase, "confirming");
  const confirmed = await advanceAgent(proposal.state, "Haan sahi hai", context("CUSTOMER_NOT_REACHABLE"));
  assert.deepEqual(confirmed.action, { kind: "reattempt", date: "2026-12-22", slot: "morning", dayOffset: 1 });
  assert.equal(finishAction(confirmed.state, confirmed.action!, true).state.outcome, "reattempt");
});

test("Sunday and dates beyond the window are rejected", async () => {
  const sunday = new Date("2026-12-20T06:00:00Z");
  assert.equal(allowedDate(istDate(sunday), sunday), false);
  assert.equal(allowedDate(istDate(now, 4), now), false);
  const result = await advanceAgent(startAgent("FUTURE_DELIVERY_REQUESTED").state,
    "Sunday morning", context("FUTURE_DELIVERY_REQUESTED"));
  assert.equal(result.state.phase, "collecting");
  assert.equal(result.action, undefined);
});

test("invalid and unserved pincodes require correction", async () => {
  let state = startAgent("ADDRESS_ISSUE").state;
  const first = await advanceAgent(state, "House 14, Green Street, near Station, pincode 40002", context("ADDRESS_ISSUE"));
  assert.equal(first.state.phase, "collecting");
  state = first.state;
  const unserved = await advanceAgent(state, "Sorry, 400021", context("ADDRESS_ISSUE"));
  assert.equal(unserved.state.phase, "collecting");
  const corrected = await advanceAgent(unserved.state, "411001", context("ADDRESS_ISSUE"));
  assert.equal(corrected.state.phase, "confirming");
  const confirmed = await advanceAgent(corrected.state, "Yes, correct", context("ADDRESS_ISSUE"));
  assert.equal(confirmed.action?.kind, "address");
  if (confirmed.action?.kind === "address") assert.equal(confirmed.action.pincode, "411001");
});

test("STOP overrides a pending action and cannot generate further replies", async () => {
  const proposal = await advanceAgent(startAgent("COD_NOT_READY").state, "Can I pay online?", context("COD_NOT_READY"));
  const stopped = await advanceAgent(proposal.state, "STOP", context("COD_NOT_READY"));
  assert.equal(stopped.action?.kind, "opt-out");
  const later = await advanceAgent(stopped.state, "Yes", context("COD_NOT_READY"));
  assert.equal(later.text, "");
  assert.equal(later.action, undefined);
});

test("abuse and discount requests never write a shipment action", async () => {
  for (const [text, outcome] of [["You are useless idiots", "close_politely"], ["Give me a discount", "no_promise"]] as const) {
    const result = await advanceAgent(startAgent("CUSTOMER_REFUSED").state, text, context("CUSTOMER_REFUSED"));
    assert.equal(result.state.outcome, outcome);
    assert.equal(result.action, undefined);
  }
});

test("Tamil and Hindi replies follow the customer's script", async () => {
  const ta = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "நாளை காலை வாருங்கள்", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(ta.state.language, "ta");
  assert.match(ta.text, /டெலிவரி/);
  const hi = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "कल शाम को भेजिए", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(hi.state.language, "hi");
  assert.equal(hi.state.phase, "confirming");
});

test("negated English and Tamil times cannot become confirmed bookings", async () => {
  for (const text of ["Do not deliver tomorrow morning", "நாளை காலை வேண்டாம்"]) {
    const first = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, text, context("CUSTOMER_NOT_REACHABLE"));
    assert.equal(first.state.phase, "collecting");
    assert.equal(first.state.pending, undefined);
    const later = await advanceAgent(first.state, "Yes", context("CUSTOMER_NOT_REACHABLE"));
    assert.equal(later.action, undefined);
  }
});

test("unrelated weather questions do not leave a delivery date behind", async () => {
  for (const text of ["What is the weather today?", "இன்று வானிலை எப்படி இருக்கிறது?"]) {
    const result = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, text, context("CUSTOMER_NOT_REACHABLE"));
    assert.equal(result.state.outcome, "redirect");
    assert.equal(result.state.partial, undefined);
  }
});

test("first contact is a language-neutral greeting without delivery details", () => {
  for (const reason of ["COD_NOT_READY", "CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "CUSTOMER_REFUSED"]) {
    assert.equal(startAgent(reason).text, "👋");
    assert.equal(startAgent(reason, "hi").text, "👋");
    assert.equal(startAgent(reason, "ta").text, "👋");
  }
});

test("standalone greetings, introductions, thanks and goodbyes use hard-coded replies", async () => {
  for (const [text, key] of [
    ["hi", "greeting"], ["hello", "greeting"],
    ["thank you", "thanks"], ["thanks", "thanks"], ["bye", "goodbye"], ["goodbye", "goodbye"]
  ] as const) {
    let classifyCalls = 0;
    let verifyCalls = 0;
    const result = await advanceAgent(startAgent("COD_NOT_READY").state, text, {
      ...context("COD_NOT_READY"), classify: async () => { classifyCalls++; return undefined; },
      verifyLanguage: async () => { verifyCalls++; return undefined; }
    });
    assert.equal(result.state.phase, "collecting", text);
    assert.equal(result.handoff, undefined, text);
    assert.equal(result.action, undefined, text);
    assert.equal(result.skipRewrite, true, text);
    assert.equal(result.text, say(result.state.language, key), text);
    assert.equal(classifyCalls, 0, text);
    assert.equal(verifyCalls, 0, text);
  }
  const named = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "I am Samarth", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(named.text, "Hi Samarth 👋 How can I help with your delivery?");
  assert.equal(named.skipRewrite, true);
  const namedShort = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "I'm Samarth", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(namedShort.text, "Hi Samarth 👋 How can I help with your delivery?");
  const TamilName = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "என் பெயர் சமர்த்", context("CUSTOMER_NOT_REACHABLE"));
  assert.equal(TamilName.text, "வணக்கம் சமர்த் 👋 டெலிவரிக்கு எப்படி உதவலாம்?");
  assert.match((await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "வணக்கம்", context("CUSTOMER_NOT_REACHABLE"))).text, /வணக்கம்/);
  assert.match((await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state, "நன்றி", context("CUSTOMER_NOT_REACHABLE"))).text, /பரவாயில்லை/);
});

test("a greeting combined with a delivery question is handled by normal intent logic", async () => {
  let classifyCalls = 0;
  const result = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state,
    "Hi, can you tell me what is happening with this order?", {
      ...context("CUSTOMER_NOT_REACHABLE"), classify: async () => { classifyCalls++; return "reattempt"; }
    });
  assert.equal(classifyCalls, 1);
  assert.equal(result.skipRewrite, undefined);
  assert.equal(result.handoff, undefined);
  assert.match(result.text, /choose a date/i);
});

test("named month dates in a customer message become a delivery proposal", async () => {
  const result = await advanceAgent(startAgent("CUSTOMER_NOT_REACHABLE").state,
    "I am Samarth, I want my order on 25th Dec in the morning", {
      ...context("CUSTOMER_NOT_REACHABLE"), now: new Date("2026-12-23T06:00:00Z")
    });
  assert.equal(result.state.phase, "confirming");
  assert.deepEqual(result.state.pending, {
    kind: "reattempt", date: "2026-12-25", slot: "morning", dayOffset: 2
  });
  assert.equal(result.action, undefined);
});
