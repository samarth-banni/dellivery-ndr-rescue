import { config } from "./config.ts";
import { pool } from "./db/pool.ts";
import { createApp } from "./app.ts";
import { TmsClient } from "./tms/client.ts";
import { processReminders } from "./agent/reminders.ts";

const tms = config.TMS_API_KEY ? new TmsClient(config.TMS_BASE_URL, config.TMS_API_KEY) : null;
const { app, startSync, finishSync, recoverWrites } = createApp(pool, tms, {
  evalEnabled: config.ENABLE_EVAL_HOOKS === "true", tmsBase: config.TMS_BASE_URL, tmsKey: config.TMS_API_KEY
});
let timer: NodeJS.Timeout | undefined;
let reminderRun: Promise<unknown> | null = null;
const reminderTimer = setInterval(() => {
  if (!reminderRun) reminderRun = processReminders(pool).catch(() => {
    process.stderr.write("Reminder processing failed.\n");
  }).finally(() => { reminderRun = null; });
}, 60000);
reminderTimer.unref();
let recoveryRun: Promise<unknown> | null = null;
const recover = () => {
  if (!recoveryRun) recoveryRun = recoverWrites().catch(() => {
    process.stderr.write("Write recovery failed.\n");
  }).finally(() => { recoveryRun = null; });
};
const recoveryTimer = setInterval(recover, 15000);
recoveryTimer.unref();
recover();
if (config.POLL_ENABLED === "true" && tms) {
  const poll = () => { void startSync().catch(() => process.stderr.write("NDR polling failed.\n")); };
  timer = setInterval(poll, config.POLL_INTERVAL_MS);
  timer.unref();
  poll();
}
app.addHook("onClose", async () => {
  if (timer) clearInterval(timer);
  clearInterval(reminderTimer);
  clearInterval(recoveryTimer);
  if (reminderRun) await reminderRun;
  if (recoveryRun) await recoveryRun;
  await finishSync();
  await pool.end();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { void app.close(); });
}
await app.listen({ host: "127.0.0.1", port: config.PORT });
process.stdout.write(`Dellivery API listening on http://127.0.0.1:${config.PORT}\n`);
