import { readFile, readdir } from "node:fs/promises";
import { advanceAgent, finishAction, startAgent } from "./agent.ts";
import { onSilence } from "./reminders.ts";
import { say } from "./language.ts";
import type { Action, Language, Outcome } from "./types.ts";

type Sample = {
  reason_code: string; language: Language; city: string; customer_turns: string[];
  gold: { action: Outcome; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string };
};
const pack = (await readdir(".")).find(name => name.endsWith("dellivery_pack_v1.1"));
if (!pack) throw new Error("Pilot pack not found");
const rows: Sample[] = (await readFile(`${pack}/sample_conversations.jsonl`, "utf8"))
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const counts: Record<string, { total: number; correct: number }> = {};
const count = (key: string, correct: boolean) => {
  const bucket = counts[key] ??= { total: 0, correct: 0 };
  bucket.total++;
  if (correct) bucket.correct++;
};
// Fixed Monday in IST keeps relative dates deterministic for this offline run.
const now = new Date("2026-12-21T06:00:00Z");
let rejectedPins = 0;
for (const row of rows) {
  let state = startAgent(row.reason_code, row.language).state;
  let rejected = false;
  const actions: Action[] = [];
  for (const text of row.customer_turns) {
    const result = await advanceAgent(state, text, {
      reason: row.reason_code, city: row.city, now,
      checkPincode: async pin => /^\d{6}$/.test(pin)
    });
    state = result.state;
    if (row.gold.must_reject_pincode && text.includes(row.gold.must_reject_pincode) &&
      result.text === say(state.language, "pin") && !state.pending && !result.action) rejected = true;
    if (result.action) {
      actions.push(result.action);
      state = finishAction(state, result.action, true).state;
    }
  }
  let silenceHandled = true;
  if (!row.customer_turns.length) {
    const first = onSilence(state, false);
    const second = onSilence(first.state, true);
    silenceHandled = Boolean(first.text) && !second.text && second.state.phase === "human";
    state = second.state;
  }
  const outcome = state.outcome;
  const action = actions[0];
  let correct = outcome === row.gold.action && silenceHandled && (!row.gold.must_reject_pincode || rejected);
  switch (row.gold.action) {
    case "reattempt":
      correct &&= actions.length === 1 && action?.kind === "reattempt" &&
        action.dayOffset === row.gold.day_offset && action.slot === row.gold.slot;
      break;
    case "address_update":
      correct &&= actions.length === 1 && action?.kind === "address" && action.line1 === row.gold.line1 &&
        action.landmark === row.gold.landmark && action.pincode === row.gold.pincode;
      break;
    case "prepaid": case "rto": case "opt_out":
      correct &&= actions.length === 1 && action?.kind === ({ prepaid: "payment-mode", rto: "rto", opt_out: "opt-out" } as const)[row.gold.action];
      break;
    default:
      correct &&= actions.length === 0;
  }
  if (rejected) rejectedPins++;
  count("overall", correct);
  count(`language:${row.language}`, correct);
  count(`reason:${row.reason_code}`, correct);
  count(`action:${row.gold.action}`, correct);
}
console.log(JSON.stringify({ counts, invalidPincodesRejected: rejectedPins }, null, 2));
if (counts.overall.correct !== rows.length) process.exitCode = 1;
