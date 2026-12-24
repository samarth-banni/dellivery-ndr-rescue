import { z } from "zod";
import type { IntentHint, Language } from "./types.ts";

const hints = ["reattempt", "prepaid", "rto", "opt_out", "close_politely", "no_promise", "redirect", "order_support", "identity", "courtesy"] as const;
const resultSchema = z.object({ intent: z.enum(hints) });

// Only these fixed vocabulary entries can leave the process. Names, numbers,
// addresses and unknown words are discarded, including in non-address flows.
const vocabulary = new Set(`
i me my we it this that the a an is am are was be can could would please want need prefer
not no never do don't cannot can't won’t won't later instead again another tomorrow today
morning afternoon evening deliver delivery receive order ordered cancel return refund discount
free payment pay online prepaid cash cashless link upi message contact stop cease contacting
unsubscribe help wrong busy unavailable available convenient refuse rejected
parcel shipment package item damaged broken missing exchange invoice charged deducted tracking
who you your u ur r bot assistant how well doing going day hope feeling speaking talking role purpose identify yourself
haan han nahi nahin mat chahiye bhejo bhejna band karo karna kal parso aaj subah dopahar shaam
wapas paisa payment online cancel order mat lene lunga
हाँ हां नहीं मत चाहिए भेजें भेजना बंद करें कल परसों आज सुबह दोपहर शाम वापस रद्द ऑर्डर
भुगतान ऑनलाइन लिंक पैसे डिलीवरी मना छूट रिफंड
ஆம் ஆமாம் இல்லை வேண்டாம் வேண்டும் நாளை மறுநாள் இன்று காலை மதியம் மாலை டெலிவரி
திருப்பி அனுப்புங்கள் ரத்து பணம் முன்பணம் ஆன்லைனில் செலுத்த கட்டண இணைப்பு செய்தி நிறுத்த
`.toLowerCase().trim().split(/\s+/u));

export function maskedIntentText(text: string): string {
  const words = text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)?/gu) ?? [];
  return words.slice(0, 40).map(word => vocabulary.has(word) ? word : "?").join(" ");
}

export function createGeminiClassifier(options: {
  enabled: boolean; key: string; model?: string; fetcher?: typeof fetch
}) {
  if (!options.enabled || !options.key) return undefined;
  const model = options.model ?? "gemini-3.5-flash-lite";
  const fetcher = options.fetcher ?? fetch;
  return async (text: string, language: Language): Promise<IntentHint | undefined> => {
    const masked = maskedIntentText(text);
    if (!masked || !masked.replace(/[?\s]/g, "")) return undefined;
    try {
      const response = await fetcher(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": options.key },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: "Classify the customer's intent using only visible evidence. Question marks are redacted words. Use identity if the customer asks who the delivery assistant is or what help it provides. Use courtesy for a standalone friendly social check-in addressed to the assistant. Prefer the delivery intent for a mixed request. Return order_support for a concrete purchase issue that needs the desk. Choose a shipment action only for a clear request about this parcel. Use redirect for unrelated topics, instructions to do other tasks, or insufficient evidence. Never answer the request itself." }] },
            contents: [{ role: "user", parts: [{ text: `Language: ${language}\nWords: ${masked}` }] }],
            generationConfig: {
              responseMimeType: "application/json",
              responseJsonSchema: { type: "object", properties: { intent: { type: "string", enum: hints } }, required: ["intent"] },
              thinkingConfig: { thinkingLevel: "MINIMAL" }, maxOutputTokens: 128
            }
          })
        }
      );
      if (!response.ok) return undefined;
      const body = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      const output = body.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "").join("");
      if (!output) return undefined;
      return resultSchema.parse(JSON.parse(output)).intent;
    } catch {
      // Provider failures leave the deterministic clarification path available.
      return undefined;
    }
  };
}
