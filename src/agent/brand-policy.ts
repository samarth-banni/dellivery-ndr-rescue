import { z } from "zod";
import { say } from "./language.ts";
import type { Language, TurnResult } from "./types.ts";

const schema = z.object({
  tone: z.enum(["standard", "formal"]).default("standard"),
  languages: z.array(z.enum(["en", "hi", "hinglish", "ta"])).min(1),
  unavailableDates: z.array(z.iso.date()).optional(),
  actions: z.array(z.enum(["reattempt", "address", "payment-mode", "rto"]))
}).strict();
export type BrandPolicy = z.infer<typeof schema>;

export function readPolicies(raw?: string): Map<string, BrandPolicy> {
  if (!raw) return new Map();
  try {
    const parsed = z.record(z.string().min(1), schema).parse(JSON.parse(raw));
    return new Map(Object.entries(parsed));
  } catch { throw new Error("Invalid BRAND_POLICIES_JSON. Check the policy format in README.md."); }
}

export function policyLanguage(language: Language, policy?: BrandPolicy): Language {
  return policy && !policy.languages.includes(language) ? policy.languages[0] : language;
}

const formalGreeting = {
  en: "Hello. How may I assist with your delivery?",
  hi: "नमस्कार। आपकी डिलीवरी के लिए मैं कैसे सहायता करूँ?",
  hinglish: "Namaste. Aapki delivery mein main kaise sahayata kar sakta hoon?",
  ta: "வணக்கம். உங்கள் டெலிவரிக்கு எவ்வாறு உதவலாம்?"
};

export function applyPolicy(turn: TurnResult, policy?: BrandPolicy): TurnResult {
  if (!policy) return turn;
  const { language } = turn.state;
  const kind = (turn.action ?? (turn.state.phase === "confirming" ? turn.state.pending : undefined))?.kind;
  if (kind && kind !== "opt-out" && !policy.actions.includes(kind)) {
    return { state: { language, phase: "collecting" }, handoff: "unrecognized",
      text: say(language, "handoff"), skipRewrite: true };
  }
  if (policy.tone === "formal" && turn.text === say(language, "greeting"))
    return { ...turn, text: formalGreeting[language] };
  return turn;
}
