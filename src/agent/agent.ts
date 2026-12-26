import type { Action, AgentContext, AgentState, TurnResult } from "./types.ts";
import { detectLanguage, preferredLanguage, say, shouldVerifyLanguage } from "./language.ts";
import { orderSupportCategory } from "./order-support.ts";
import { checkInLanguage } from "./courtesy.ts";
import { applyPolicy, policyLanguage } from "./brand-policy.ts";
import {
  allowedDate, asksPromise, dayOffset, extractAddress, extractSchedule, isAbuse,
  isConfirmation, isNegative, isOffTopic, isOptOut, rejectsSchedule, wantsPrepaid, wantsRto
} from "./extract.ts";

export function startAgent(reason: string, preferred?: string | null) {
  const language = preferredLanguage(preferred);
  // The initial language is unknown, so open with a neutral greeting only.
  // The TMS reason remains in conversation context and guides the next turn.
  return { state: { language, phase: "collecting" } as AgentState, text: "👋" };
}

const reasonPrompt = {
  CUSTOMER_NOT_REACHABLE: "unreachable", DOOR_LOCKED: "unreachable", FUTURE_DELIVERY_REQUESTED: "future",
  ADDRESS_ISSUE: "address", COD_NOT_READY: "cod", CUSTOMER_REFUSED: "refused"
} as const;

function propose(state: AgentState, action: Action): TurnResult {
  const next: AgentState = { ...state, phase: "confirming", pending: action, outcome: undefined };
  const l = next.language;
  const text = action.kind === "reattempt" ? say(l, "schedule", { date: action.date, slot: action.slot }) :
    action.kind === "address" ? say(l, "addressConfirm", action) :
    action.kind === "payment-mode" ? say(l, "prepaid") : say(l, "rto");
  return { state: next, text };
}

export async function advanceAgent(previous: AgentState, text: string, context: AgentContext): Promise<TurnResult> {
  let pincodeUnavailable = false;
  const checkPincode = async (pin: string) => {
    try { return await context.checkPincode(pin); }
    catch { pincodeUnavailable = true; return false; }
  };
  const result = await decideTurn(previous, text, { ...context, checkPincode });
  if (pincodeUnavailable) {
    const language = result.state.language;
    return { state: { ...result.state, phase: "collecting", pending: undefined }, text: say(language, "handoff"), handoff: "order_query", skipRewrite: true };
  }
  return applyPolicy(result, context.policy);
}

async function decideTurn(previous: AgentState, text: string, context: AgentContext): Promise<TurnResult> {
  let language = policyLanguage(detectLanguage(text.trim(), previous.language), context.policy);
  let state: AgentState = { ...previous, language };
  const reply = (message: string): TurnResult => ({ state, text: message });
  if (state.phase === "opted_out") return reply("");
  if (isOptOut(text)) {
    state = { language, phase: "opted_out", outcome: "opt_out" };
    return { state, text: say(language, "opt"), action: { kind: "opt-out" } };
  }
  if (state.phase === "human") return reply("");
  if (state.phase === "write_pending") return reply("");
  if (state.phase === "closed") return { ...reply(say(language, "close")), skipRewrite: true };
  if (/\b(?:do not|don['’]t|cannot|can['’]t) (?:speak|understand) english\b/iu.test(text)) {
    language = policyLanguage("hi", context.policy);
    return { state: { ...state, language }, text: language === "hi" ? "आप हिंदी या தமிழ் में जवाब दे सकते हैं।" : say(language, "greeting"), skipRewrite: true };
  }
  if (/[\p{Script=Bengali}\p{Script=Gujarati}]/u.test(text) && !/[\p{Script=Tamil}\p{Script=Devanagari}]/u.test(text)) {
    language = policyLanguage("en", context.policy);
    const response = language === "en" ? "I can help in English, Hindi, Hinglish or Tamil. Which language works for you?" : say(language, "greeting");
    return { state: { ...state, language }, text: response, skipRewrite: true };
  }
  const checkIn = checkInLanguage(text);
  if (checkIn) {
    language = policyLanguage(checkIn, context.policy);
    return { state: { ...previous, language }, text: say(language, "checkIn"), skipRewrite: true };
  }
  const question = text.toLowerCase().trim().replace(/[?!.।]+$/u, "").trim();
  const identityReply = () => ({ state: { ...previous, language }, text: say(language, "identity"), skipRewrite: true });
  if (/^(?:(?:hi|hey|hello)[, ]+)?(?:who (?:are|r) (?:you|u)|who (?:am i (?:talking|speaking) to|is this)|(?:what is|what['’]s) (?:your|ur) (?:name|role)|what can (?:you|u) (?:do|help (?:me )?with)|are (?:you|u) (?:a bot|an assistant)|(?:aap|tum) (?:kaun|kon) (?:ho|hain)|आप कौन हैं|तुम कौन हो|நீங்கள் யார்|நீ யார்|neenga yaaru?)$/iu.test(question)) {
    if (!context.policy && /^(?:aap|tum) /u.test(question)) language = "hinglish";
    if (!context.policy && question.startsWith("neenga ")) language = "ta";
    return identityReply();
  }
  if (isAbuse(text)) {
    state = { language, phase: "closed", outcome: "close_politely" };
    return reply(say(language, "close"));
  }
  // Keep short courtesies local and hard-coded; only a standalone greeting
  // uses this path, so a greeting plus a delivery issue reaches intent handling.
  const standaloneGreeting = /^(?:hi|hi there|hello|hello there|hey|hey there|howdy|good morning|good afternoon|good evening|vanakkam|namaste|नमस्ते|नमस्कार|வணக்கம்)[.! ,।]*$/iu;
  const introduction = text.trim().match(/^(?:(?:hi|hello|hey)\s+)?(?:i am|i'm|this is|my name is)\s+([\p{L}][\p{L}\p{M}'’-]{0,30}(?:\s+[\p{L}][\p{L}\p{M}'’-]{0,30})?)[.! ,।]*$|^(?:my name is|mera naam|मेरा नाम|என் பெயர்)\s+([\p{L}][\p{L}\p{M}'’-]{0,30}(?:\s+[\p{L}][\p{L}\p{M}'’-]{0,30})?)(?:\s+(?:hai|है))?[.! ,।]*$/iu);
  if (introduction && !/\b(?:busy|available|home|away|waiting|not|ready|free|here|tomorrow|today|unavailable|paying)\b/i.test(introduction[1] ?? "")) {
    const name = introduction[1] ?? introduction[2];
    return { ...reply(say(language, "introGreeting", { name })), skipRewrite: true };
  }
  if (standaloneGreeting.test(text.trim())) {
    if (state.phase === "confirming" && state.pending) {
      return { ...propose(state, state.pending), skipRewrite: true };
    }
    if (state.phase === "collecting" && state.greeted) {
      return { ...reply(say(language, reasonPrompt[context.reason as keyof typeof reasonPrompt] ?? "details")), skipRewrite: true };
    }
    state = { ...state, greeted: true };
    return { ...reply(say(language, "greeting")), skipRewrite: true };
  }
  if (/^(?:thanks|thanks a lot|thank you|thank you so much|thank u|thankyou|thx|shukriya|dhanyavaad|धन्यवाद|शुक्रिया|நன்றி|ரொம்ப நன்றி|nandri|romba nandri)[.! ,।]*$/iu.test(text.trim())) {
    return { ...reply(say(language, "thanks")), skipRewrite: true };
  }
  if (/^(?:bye|bye bye|goodbye|good bye|see you|take care|போய் வருகிறேன்|போயிட்டு வரேன்|பிரியாவிடை|अलविदा|फिर मिलेंगे|चलता हूँ|चलती हूँ)[.! ,।]*$/iu.test(text.trim())) {
    if (state.phase === "confirming") state = { language, phase: "collecting" };
    return { ...reply(say(language, "goodbye")), skipRewrite: true };
  }
  if (isOffTopic(text)) {
    if (state.phase !== "resolved") state = { language, phase: "collecting", outcome: "redirect" };
    return { ...reply(say(language, "redirect")), skipRewrite: true };
  }
  if (state.phase === "resolved" && state.outcome === "reattempt") {
    const requested = extractSchedule(text, context.now);
    if ((requested.date && requested.slot) || /\breschedule\b/i.test(text)) {
      state = { language, phase: "collecting" };
    }
  }
  if (state.phase === "resolved") {
    const category = orderSupportCategory(text);
    if (category) return { state, text: say(language, "handoff"), handoff: category, skipRewrite: true };
    const social = await context.classify?.(text, language);
    if (social === "identity") return identityReply();
    if (social === "courtesy") return { state, text: say(language, "checkIn"), skipRewrite: true };
    return { state, text: say(language, "redirect"), skipRewrite: true };
  }
  if (context.verifyLanguage && shouldVerifyLanguage(text, language)) {
    try {
      language = policyLanguage(await context.verifyLanguage(text, language) ?? language, context.policy);
    } catch {
      // Keep the local result if the verifier is unavailable.
    }
    state = { ...state, language };
  }
  const supportCategory = orderSupportCategory(text);
  if (supportCategory) {
    // Record the issue while keeping the delivery flow available next turn.
    // A pending proposal must be confirmed again after an unrelated issue.
    state = { language, phase: "collecting" };
    return { state, text: say(language, "handoff"), handoff: supportCategory };
  }
  if (asksPromise(text)) {
    state = { language, phase: "collecting", outcome: "no_promise" };
    return reply(say(language, "promise"));
  }
  if (state.pending && state.phase === "confirming") {
    if (isConfirmation(text)) {
      const action = state.pending;
      if (action.kind === "reattempt" && (!allowedDate(action.date, context.now) || context.policy?.unavailableDates?.includes(action.date))) {
        state = { language, phase: "collecting" };
        return reply(say(language, "date"));
      }
      if (action.kind === "address" && !(await context.checkPincode(action.pincode))) {
        state = { language, phase: "collecting", partial: { ...action, pincode: undefined } };
        return reply(say(language, "pin"));
      }
      state = { ...state, phase: "write_pending" };
      return { state, text: "", action };
    }
    if (isNegative(text)) {
      state = { language, phase: "collecting" };
      return reply(say(language, "details"));
    }
    state = { ...state, phase: "collecting", pending: undefined };
  }
  const slotChoices = new Set(text.toLowerCase().match(/\b(?:morning|afternoon|evening)\b/g));
  if (slotChoices.size > 1 || /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{1,2}\s+baje\b/iu.test(text)) {
    return { state: { language, phase: "collecting" }, text: say(language, "date") };
  }
  const schedule = extractSchedule(text, context.now);
  if ((schedule.date || schedule.slot) && rejectsSchedule(text)) {
    state = { language, phase: "collecting" };
    return reply(say(language, "date"));
  }
  if (/\b(?:do not|don't|don’t|never|cannot|can't|can't afford to)\s+(?:want\s+(?:to\s+)?|please\s+)?(?:cancel|return|pay online|prepaid)|\b(?:no|not)\s+(?:prepaid|upi|payment link)|\b(?:cancel|return|prepaid)\s+(?:mat|nahi)\b|रद्द मत|वापस मत|முன்பணம் வேண்டாம்/iu.test(text)) {
    state = { language, phase: "collecting" };
    return reply(say(language, "details"));
  }
  if (wantsRto(text)) return propose(state, { kind: "rto" });
  if (wantsPrepaid(text)) return propose(state, { kind: "payment-mode" });

  if (/^(?:any\s*time|any slot)[.! ]*$/iu.test(text.trim())) return reply(say(language, "date"));
  const address = extractAddress(text);
  if (address.line1 && address.line1.length > 500) {
    return { state: { language, phase: "collecting" }, text: say(language, "address"), skipRewrite: true };
  }
  if (new Set(text.match(/\b\d{6}\b/g)).size > 1) {
    state = { language, phase: "collecting", partial: { ...state.partial, ...address, pincode: undefined } };
    return reply(say(language, "choosePin"));
  }
  if ((context.reason === "ADDRESS_ISSUE" || address.line1 || state.partial?.line1) && (address.line1 || address.landmark || address.pincode)) {
    if (context.policy && !context.policy.actions.includes("address")) {
      return { state: { language, phase: "collecting" }, text: say(language, "handoff"), handoff: "order_query" };
    }
    const partial = { ...state.partial, ...address };
    state = { ...state, phase: "collecting", partial, outcome: undefined };
    if (partial.pincode && (partial.pincode.length !== 6 || !(await context.checkPincode(partial.pincode)))) {
      return reply(say(language, "pin"));
    }
    if (partial.line1 && partial.landmark && partial.pincode) {
      return propose(state, {
        kind: "address", line1: partial.line1, landmark: partial.landmark,
        city: partial.city ?? context.city, pincode: partial.pincode
      });
    }
    return reply(say(language, "address"));
  }

  if (schedule.date || schedule.slot) {
    // A date can be incidental to a different request. For a longer English
    // sentence without shipment vocabulary, require evidence of scheduling.
    const ambiguous = language === "en" && text.trim().split(/\s+/u).length >= 5 &&
      !/\b(deliver\w*|parcel|order|shipment|reschedule|attempt|slot|come|bring|available|home|receive)\b/iu.test(text) &&
      !/(?:^|[.!?]\s+)(?:please\s+)?(?:today|tomorrow|day after tomorrow|\d)/iu.test(text.trim());
    if (ambiguous && await context.classify?.(text, language) !== "reattempt") {
      return { state: { language, phase: "collecting", outcome: "redirect" }, text: say(language, "redirect"), skipRewrite: true };
    }
    const partial = { ...state.partial, ...schedule };
    state = { ...state, phase: "collecting", partial, outcome: undefined };
    if (partial.date && (!allowedDate(partial.date, context.now) || context.policy?.unavailableDates?.includes(partial.date))) return reply(say(language, "date"));
    if (partial.date && partial.slot) {
      return propose(state, {
        kind: "reattempt", date: partial.date, slot: partial.slot, dayOffset: dayOffset(partial.date, context.now)
      });
    }
    return reply(say(language, "date"));
  }
  if (isConfirmation(text) || isNegative(text)) return reply(say(language, "details"));
  if (context.reason === "NOT_ORDERED" && /^why did (?:the |my )?delivery fail[?.! ]*$/i.test(text.trim())) return reply("Did you place this order?");
  if (/^(?:(?:hi|hello)[, ]+)?(?:help(?: me)?|what happened|what is the (?:issue|problem)|why did (?:the |my )?delivery fail|kya hua|क्या हुआ|என்ன ஆச்சு|enna aachu)[?.! ]*$/iu.test(text.trim())) {
    return reply(say(language, reasonPrompt[context.reason as keyof typeof reasonPrompt] ?? "details"));
  }
  const mentionsOrder = /\b(?:orders?|delivery|deliver|courier|parcel|shipment|tracking|address|package|pincode|cashless|payment|prepaid|upi|refund|item|product)\b|ऑर्डर|डिलीवरी|पार्सल|भुगतान|ஆர்டர்|டெலிவரி|பார்சல்|முகவரி/iu.test(text);
  if (context.classify) {
    const hint = await context.classify(text, language);
    if (hint === "identity") return identityReply();
    if (hint === "courtesy") return { state: { ...previous, language }, text: say(language, "checkIn"), skipRewrite: true };
    if (hint === "order_support") {
      return { state: { language, phase: "collecting" }, text: say(language, "handoff"), handoff: "order_query" };
    }
    if (hint === "redirect") {
      return { state: { language, phase: "collecting", outcome: "redirect" }, text: say(language, "redirect"), skipRewrite: true };
    }
    if (hint === "prepaid" && /\b(pay|payment|prepaid|cashless|upi|online)\b|भुगतान|பணம்/iu.test(text))
      return propose(state, { kind: "payment-mode" });
    if (hint === "rto" && /\b(return|cancel|send back|wapas)\b|वापस|रद्द|திருப்பி/iu.test(text))
      return propose(state, { kind: "rto" });
    if (hint === "opt_out" && /\b(stop|unsubscribe|contact|message)\b|संदेश|செய்தி/iu.test(text)) {
      return { state: { language, phase: "opted_out", outcome: "opt_out" }, text: say(language, "opt"), action: { kind: "opt-out" } };
    }
    if (hint === "close_politely") {
      return { state: { language, phase: "closed", outcome: "close_politely" }, text: say(language, "close") };
    }
    if (hint === "no_promise") {
      state = { language, phase: "collecting", outcome: "no_promise" };
      return reply(say(language, "promise"));
    }
    if (hint === "reattempt") {
      state = { language, phase: "collecting" };
      return reply(say(language, "date"));
    }
  }
  state = { language, phase: "collecting", outcome: "redirect" };
  if (mentionsOrder) return { state, text: say(language, "handoff"), handoff: "unrecognized" };
  return { state, text: say(language, "redirect"), skipRewrite: true };
}

export function finishAction(state: AgentState, action: Action, success: boolean, rejection?: number | null): TurnResult {
  if (!success && rejection === 404) {
    const language = state.language;
    return { state: { language, phase: "closed", outcome: "close_politely" }, text: say(language, "close") };
  }
  if (!success && rejection === 422 && (action.kind === "address" || action.kind === "reattempt")) {
    return { state: { language: state.language, phase: "collecting" },
      text: say(state.language, action.kind === "address" ? "address" : "unreachable") };
  }
  const outcomes = {
    reattempt: "reattempt", address: "address_update", "payment-mode": "prepaid", rto: "rto", "opt-out": "opt_out"
  } as const;
  if (action.kind === "opt-out") {
    return { state: { language: state.language, phase: "opted_out", outcome: "opt_out" }, text: say(state.language, "opt") };
  }
  if (!success) return { state: { ...state, phase: "human" }, text: say(state.language, "failed") };
  return {
    state: { language: state.language, phase: "resolved", outcome: outcomes[action.kind] },
    text: say(state.language, action.kind === "payment-mode" ? "paid" : "done")
  };
}
