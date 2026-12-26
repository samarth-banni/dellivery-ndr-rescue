import { z } from "zod";

const environment = z.object({
  DATABASE_URL: z.string().min(1),
  TMS_BASE_URL: z.string().url().default("https://d2fx6o52qv8n2b.cloudfront.net"),
  TMS_API_KEY: z.string().default(""),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  POLL_ENABLED: z.enum(["true", "false"]).default("false"),
  POLL_INTERVAL_MS: z.coerce.number().int().min(60000).default(300000),
  ENABLE_EVAL_HOOKS: z.enum(["true", "false"]).default("false"),
  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_BOT_USERNAME: z.string().default(""),
  TELEGRAM_WEBHOOK_SECRET: z.string().default("")
});

export const config = environment.parse(process.env);

if (process.env.VERCEL && config.TMS_BASE_URL !== "https://d2fx6o52qv8n2b.cloudfront.net") {
  throw new Error("The pilot requires the sandbox TMS");
}
