export type Language = "en" | "hinglish" | "hi" | "ta";
export type Slot = "morning" | "afternoon" | "evening";
export type Action =
  | { kind: "reattempt"; date: string; slot: Slot; dayOffset: number }
  | { kind: "address"; line1: string; landmark: string; city: string; pincode: string }
  | { kind: "payment-mode" }
  | { kind: "rto" }
  | { kind: "opt-out" };
export type Outcome = "reattempt" | "address_update" | "prepaid" | "rto" | "opt_out" |
  "no_reply" | "close_politely" | "redirect" | "no_promise" | "support_handoff";
export type SupportCategory = "damaged_item" | "wrong_item" | "missing_item" | "product_issue" | "billing" | "refund" | "order_query" | "unrecognized";
export type AgentState = {
  greeted?: boolean;
  language: Language;
  phase: "collecting" | "confirming" | "resolved" | "closed" | "opted_out" | "human" | "write_pending";
  pending?: Action;
  partial?: { date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string; city?: string };
  outcome?: Outcome;
};
export type TurnResult = { state: AgentState; text: string; action?: Action; handoff?: SupportCategory; skipRewrite?: boolean };
export type AgentContext = {
  policy?: import("./brand-policy.ts").BrandPolicy;
  reason: string;
  city: string;
  now: Date;
  checkPincode: (pin: string) => Promise<boolean>;
  classify?: (text: string, language: Language) => Promise<IntentHint | undefined>;
  verifyLanguage?: (text: string, local: Language) => Promise<Language | undefined>;
};
export type IntentHint = "reattempt" | "prepaid" | "rto" | "opt_out" | "close_politely" | "no_promise" | "redirect" | "order_support" | "identity" | "courtesy";
