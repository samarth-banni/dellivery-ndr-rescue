import { readFile, readdir } from "node:fs/promises";
import { advanceAgent, finishAction, startAgent } from "./agent.ts";
import type { Language, Outcome } from "./types.ts";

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
  for (const text of row.customer_turns) {
    const result = await advanceAgent(state, text, {
      reason: row.reason_code, city: row.city, now,
      checkPincode: async pin => /^\d{6}$/.test(pin)
    });
    state = result.state;
    if (row.gold.must_reject_pincode && text.includes(row.gold.must_reject_pincode) && state.phase !== "confirming") rejected = true;
    if (result.action) state = finishAction(state, result.action, true).state;
  }
  const outcome = row.customer_turns.length ? state.outcome : "no_reply";
  let correct = outcome === row.gold.action;
  if (correct && outcome === "reattempt") {
    // The resolved state drops the proposal, so retain action fields while replaying below.
    let replay = startAgent(row.reason_code, row.language).state;
    for (const text of row.customer_turns) {
      const result = await advanceAgent(replay, text, { reason: row.reason_code, city: row.city, now, checkPincode: async () => true });
      replay = result.state;
      if (result.action?.kind === "reattempt") {
        correct = result.action.dayOffset === row.gold.day_offset && result.action.slot === row.gold.slot;
      }
    }
  }
  if (correct && outcome === "address_update") {
    let replay = startAgent(row.reason_code, row.language).state;
    for (const text of row.customer_turns) {
      const result = await advanceAgent(replay, text, { reason: row.reason_code, city: row.city, now, checkPincode: async () => true });
      replay = result.state;
      if (result.action?.kind === "address") {
        correct = result.action.line1 === row.gold.line1 && result.action.landmark === row.gold.landmark && result.action.pincode === row.gold.pincode;
      }
    }
  }
  if (rejected) rejectedPins++;
  count("overall", correct);
  count(`language:${row.language}`, correct);
  count(`reason:${row.reason_code}`, correct);
  count(`action:${row.gold.action}`, correct);
}
console.log(JSON.stringify({ counts, invalidPincodesRejected: rejectedPins }, null, 2));
