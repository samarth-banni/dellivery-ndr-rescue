import type { Language } from "./types.ts";

const unsafe = /https?:\/\/|\b(?:refund|discount|free|guarantee|compensation|cashback|coupon)\b|रिफंड|छूट|திருப்பித்தொகை|தள்ளுபடி/iu;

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
            systemInstruction: { parts: [{ text: "You write concise customer replies for a delivery recovery chat. Stay strictly within the delivery or order issue context. Do not answer requests for poems, stories, code, general knowledge, or unrelated topics. Do not invent facts, dates, slots, addresses, landmarks, pincodes, shipment status, or actions. Never promise or offer refunds, discounts, compensation, cashback, coupons, or guaranteed delivery. Never claim a TMS action succeeded. The application has already decided the approved reply and all actions. Use recent context only to understand language and tone. Rewrite the approved reply with the same meaning, in the requested language, in one short message. If the customer needs an unrelated order issue handled, say the team will contact them. Return only the customer-facing reply." }] },
            contents: [
              ...context.slice(-6).map(item => ({ role: item.role, parts: [{ text: item.text }] })),
              { role: "user", parts: [{ text: JSON.stringify({ language, approved_reply: approvedReply }) }] }
            ],
            generationConfig: { thinkingConfig: { thinkingLevel: "MINIMAL" }, maxOutputTokens: 100 }
          })
        }
      );
      if (!response.ok) return approvedReply;
      const data = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      const output = data.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "").join("").trim();
      if (!output || output.length > 280 || /\d|@|https?:\/\//u.test(output) || unsafe.test(output)) return approvedReply;
      return output;
    } catch {
      return approvedReply;
    }
  };
}
