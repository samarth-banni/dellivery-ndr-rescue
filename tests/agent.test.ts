import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceAgent, finishAction, startAgent } from "../src/agent/agent.ts";
import { allowedDate, istDate } from "../src/agent/extract.ts";
import type { AgentContext } from "../src/agent/types.ts";

const now = new Date("2026-12-21T06:00:00Z"); // Monday, IST
const context = (reason: string): AgentContext => ({
  reason, city: "Pune", now, checkPincode: async pin => pin === "411001"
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

test("greetings and customer introductions keep the COD delivery flow active", async () => {
  assert.match(startAgent("COD_NOT_READY").text, /^Hi!/);
  for (const text of ["hi", "hello", "I am Samarth", "I'm Samarth", "This is Samarth"]) {
    const result = await advanceAgent(startAgent("COD_NOT_READY").state, text, context("COD_NOT_READY"));
    assert.equal(result.state.phase, "collecting", text);
    assert.equal(result.state.outcome, undefined, text);
    assert.equal(result.handoff, undefined, text);
    assert.equal(result.action, undefined, text);
    assert.match(result.text, /prepaid|payment link|delivery attempt/i, text);
  }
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
