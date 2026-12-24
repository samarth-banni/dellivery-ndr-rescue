import type { Language } from "./types.ts";

// Match the whole utterance: a social opener must not swallow a delivery request.
const checkIns: [Language, RegExp][] = [
  ["en", /^(?:how (?:are you(?: doing| today)?|have you been|is it going|is your day(?: going)?)|what is up|what's up|sup|hope you(?:'re| are) (?:doing )?well)$/u],
  ["hinglish", /^(?:(?:aap|tum) )?kais[aei] (?:ho|hain|hai)|^kya haal (?:hai|hain)$/u],
  ["hi", /^(?:(?:आप|तुम) )?कैस[ेी] (?:हैं|हो)|^क्या हाल है$/u],
  ["ta", /^(?:(?:நீங்கள்|நீங்க) )?எப்படி (?:இருக்கிறீர்கள்|இருக்கீங்க|இருக்கிறாய்)|^(?:neenga )?eppadi (?:irukkeenga|irukkinga|irukka)$/u]
];

export function checkInLanguage(text: string): Language | undefined {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/[’‘]/gu, "'")
    .replace(/[,.!?।👋🙂😊]+/gu, " ").replace(/\s+/gu, " ").trim()
    .replace(/^(?:hi|hey|hello|namaste|vanakkam) /u, "")
    .replace(/\bhru\b/gu, "how are you").replace(/\br\b/gu, "are").replace(/\bu\b/gu, "you")
    .replace(/^how's /u, "how is ").replace(/^whats /u, "what's ");
  return checkIns.find(([, pattern]) => normalized.match(pattern)?.[0] === normalized && normalized.length > 0)?.[0];
}
