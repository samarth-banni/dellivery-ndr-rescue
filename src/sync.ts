import { config } from "./config.ts";
import { pool } from "./db/pool.ts";
import { syncNdrs } from "./ingestion.ts";
import { TmsClient } from "./tms/client.ts";
import { ConversationService } from "./agent/service.ts";

try {
  const tms = new TmsClient(config.TMS_BASE_URL, config.TMS_API_KEY);
  const conversations = new ConversationService(pool, tms);
  const result = await syncNdrs(pool, tms, event => conversations.startFromNdr(event, config.TMS_API_KEY, tms, "poll"));
  process.stdout.write(JSON.stringify(result) + "\n");
} finally {
  await pool.end();
}
