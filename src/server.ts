import { config } from "./config.ts";
import { pool } from "./db/pool.ts";
import { createApp } from "./app.ts";
import { TmsClient } from "./tms/client.ts";
import { processReminders } from "./agent/reminders.ts";
import { refreshShipmentObservations } from "./ops/observations.ts";

const tms = config.TMS_API_KEY ? new TmsClient(config.TMS_BASE_URL, config.TMS_API_KEY) : null;
const { app, startSync, finishSync, recoverWrites } = createApp(pool, tms, {
  opsPassword: process.env.OPS_PASSWORD,
  evalEnabled: !process.env.VERCEL && config.ENABLE_EVAL_HOOKS === "true", tmsBase: config.TMS_BASE_URL, tmsKey: config.TMS_API_KEY,
  telegram: config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_BOT_USERNAME && config.TELEGRAM_WEBHOOK_SECRET ? {
    token: config.TELEGRAM_BOT_TOKEN, username: config.TELEGRAM_BOT_USERNAME,
    webhookSecret: config.TELEGRAM_WEBHOOK_SECRET
  } : undefined
});
if (!process.env.VERCEL) {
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
  let observationRun: Promise<unknown> | null = null;
  const observe = () => {
    if (tms && !observationRun) observationRun = refreshShipmentObservations(pool, tms).catch(() => {
      process.stderr.write("Shipment observation refresh failed.\n");
    }).finally(() => { observationRun = null; });
  };
  const observationTimer = setInterval(observe, 60000);
  observationTimer.unref();
  observe();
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
    clearInterval(observationTimer);
    if (reminderRun) await reminderRun;
    if (recoveryRun) await recoveryRun;
    if (observationRun) await observationRun;
    await finishSync();
    await pool.end();
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => { void app.close(); });
  }
}
await app.listen({ host: config.HOST, port: config.PORT });
process.stdout.write(`Dellivery API listening on http://127.0.0.1:${config.PORT}\n`);
