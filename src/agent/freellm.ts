import { z } from "zod";
import { maskedIntentText } from "./gemini.ts";
import { languageEvidence } from "./language.ts";
import type { IntentHint, Language } from "./types.ts";

const intentSchema = z.object({ intent: z.enum(["reattempt", "prepaid", "rto", "opt_out", "close_politely", "no_promise", "redirect"]) });
const languageSchema = z.object({ language: z.enum(["en", "hi", "hinglish", "ta", "unknown"]) });

export function withProviderFallback<Input extends unknown[], Output>(
  primary?: (...input: Input) => Promise<Output | undefined>,
  secondary?: (...input: Input) => Promise<Output | undefined>
) {
  if (!primary) return secondary;
  if (!secondary) return primary;
  return async (...input: Input): Promise<Output | undefined> =>
    await primary(...input) ?? await secondary(...input);
}

// FreeLLMAPI exposes an OpenAI-compatible chat completions endpoint.
export function createFreeLlm(options: {
  baseUrl: string; key: string; model: string; fetcher?: typeof fetch;
}) {
  if (!options.baseUrl || !options.key || !options.model) return undefined;
  const fetcher = options.fetcher ?? fetch;
  async function classifyJson(instruction: string, evidence: unknown): Promise<unknown> {
    try {
      const response = await fetcher(`${options.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.key}` },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model: options.model, temperature: 0, max_tokens: 60,
          messages: [
            { role: "system", content: instruction + " Return one JSON object only." },
            { role: "user", content: JSON.stringify(evidence) }
          ]
        })
      });
      if (!response.ok) return undefined;
      const body = await response.json() as { choices?: { message?: { content?: string } }[] };
      const content = body.choices?.[0]?.message?.content;
      return content ? JSON.parse(content.trim()) : undefined;
    } catch { return undefined; }
  }
  return {
    classify: async (text: string, language: Language): Promise<IntentHint | undefined> => {
      const words = maskedIntentText(text);
      if (!words.replace(/[?\s]/g, "")) return undefined;
      const result = intentSchema.safeParse(await classifyJson(
        'Classify delivery intent. Use {"intent":"reattempt|prepaid|rto|opt_out|close_politely|no_promise|redirect"}. Choose redirect when unclear.',
        { language, words }
      ));
      return result.success ? result.data.intent : undefined;
    },
    verifyLanguage: async (text: string, local: Language): Promise<Language | undefined> => {
      const evidence = languageEvidence(text);
      if (!evidence.scripts.latin && !evidence.scripts.devanagari && !evidence.scripts.tamil) return undefined;
      const result = languageSchema.safeParse(await classifyJson(
        'Identify language from fixed vocabulary and scripts. Use {"language":"en|hi|hinglish|ta|unknown"}. Roman Tamil is ta. Return unknown if unclear.',
        { local, evidence }
      ));
      return result.success && result.data.language !== "unknown" ? result.data.language : undefined;
    }
  };
}
