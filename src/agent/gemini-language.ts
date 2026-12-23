import { z } from "zod";
import { languageEvidence } from "./language.ts";
import type { Language } from "./types.ts";

const resultSchema = z.object({ language: z.enum(["en", "hi", "hinglish", "ta", "unknown"]) });

export function createGeminiLanguageVerifier(options: {
  enabled: boolean; key: string; model?: string; fetcher?: typeof fetch;
}) {
  if (!options.enabled || !options.key) return undefined;
  const fetcher = options.fetcher ?? fetch;
  const model = options.model ?? "gemini-3.5-flash-lite";
  return async (text: string, local: Language): Promise<Language | undefined> => {
    const evidence = languageEvidence(text);
    if (!evidence.scripts.latin && !evidence.scripts.devanagari && !evidence.scripts.tamil) return undefined;
    try {
      const response = await fetcher(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": options.key },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: "Verify the language using only the supplied script indicators and unordered vocabulary. en is English, hi is Hindi, hinglish is Roman Hindi or Hindi-English, ta includes Roman Tamil and Tamil script. Return unknown if evidence is insufficient. Do not infer delivery intent." }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify({ local, evidence }) }] }],
            generationConfig: {
              responseMimeType: "application/json",
              responseJsonSchema: {
                type: "object", properties: { language: { type: "string", enum: ["en", "hi", "hinglish", "ta", "unknown"] } },
                required: ["language"]
              },
              thinkingConfig: { thinkingLevel: "MINIMAL" }, maxOutputTokens: 64
            }
          })
        }
      );
      if (!response.ok) return undefined;
      const body = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      const output = body.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "").join("");
      if (!output) return undefined;
      const language = resultSchema.parse(JSON.parse(output)).language;
      return language === "unknown" ? undefined : language;
    } catch {
      return undefined;
    }
  };
}
