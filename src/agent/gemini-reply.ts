import type { Language } from "./types.ts";

const unsafe = /https?:\/\/|\b(?:refund|discount|free|guarantee|compensation|cashback|coupon)\b|रिफंड|छूट|திருப்பித்தொகை|தள்ளுபடி/iu;
const tokens = (text: string) => new Set((text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []));
const functionWords = new Set("a an the and or for of to in on with me you us we i please can could would should it this that my our your is are be do".split(" "));

function rankCandidate(candidate: string, approvedReply: string): number | undefined {
  const output = candidate.trim();
  if (!output || output.length > 280 || /\d|@|https?:\/\//u.test(output) || unsafe.test(output)) return;
  const source = tokens(approvedReply);
  const draft = tokens(output);
  if (!source.size || !draft.size) return;
  const shared = [...draft].filter(token => source.has(token)).length;
  const coverage = shared / Math.max(source.size, draft.size);
  const newClaims = [...draft].filter(token => !source.has(token) && !functionWords.has(token)).length;
  // Require strong overlap and no new content words, so model rewrites cannot
  // introduce new shipment facts or requests.
  if (coverage < 0.55 || newClaims > 0) return;
  return coverage + (approvedReply.length - output.length) / 1000;
}

export function createGeminiReply(options: { enabled: boolean; key: string; model?: string; fetcher?: typeof fetch }) {
  if (!options.enabled || !options.key) return undefined;
  const model = options.model ?? "gemini-3.5-flash-lite";
  const fetcher = options.fetcher ?? fetch;
  return async (approvedReply: string, language: Language, context: Array<{ role: "user" | "model"; text: string }> = []): Promise<string> => {
    // Keep personal data and shipment-specific details out of model prompts.
    if (!approvedReply || /\d|@|https?:\/\//u.test(approvedReply)) return approvedReply;
    try {
      const response = await fetcher(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": options.key },
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: "You write concise customer replies for a delivery recovery chat. Stay strictly within the delivery or order issue context. Do not answer requests for poems, stories, code, general knowledge, or unrelated topics. Do not invent facts, dates, slots, addresses, landmarks, pincodes, shipment status, or actions. Never promise or offer refunds, discounts, compensation, cashback, coupons, or guaranteed delivery. Never claim a TMS action succeeded. The application has already decided the approved reply and all actions. Use recent context only to understand language and tone. Generate one concise candidate rewrite of the approved reply, with the same meaning and in the requested language. Keep every candidate strictly within the delivery or order issue context. If the customer needs an unrelated order issue handled, use only the approved handoff meaning. Do not add facts or actions. Return only the customer-facing reply." }] },
            contents: [
              ...context.slice(-6).map(item => ({ role: item.role, parts: [{ text: item.text }] })),
              { role: "user", parts: [{ text: JSON.stringify({ language, approved_reply: approvedReply }) }] }
            ],
            generationConfig: { thinkingConfig: { thinkingLevel: "MINIMAL" }, candidateCount: 3, maxOutputTokens: 240 }
          })
        }
      );
      if (!response.ok) return approvedReply;
      const data = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      const drafts = (data.candidates ?? []).flatMap(candidate =>
        candidate.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "") ?? []);
      const ranked = drafts.map(text => ({ text: text.trim(), score: rankCandidate(text, approvedReply) }))
        .filter((item): item is { text: string; score: number } => item.score !== undefined)
        .sort((a, b) => b.score - a.score);
      return ranked[0]?.text ?? approvedReply;
    } catch {
      return approvedReply;
    }
  };
}
