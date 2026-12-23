import { pool } from "./pool.ts";

try {
  const result = await pool.query(`SELECT current_database() AS database,
    current_setting('server_version') AS version,
    (SELECT count(*)::int FROM ndr_events) AS ndrs,
    (SELECT count(*)::int FROM ndr_events WHERE source='poll') AS pilot_ndrs,
    (SELECT count(*)::int FROM timeline_events) AS timeline_events,
    (SELECT count(*)::int FROM conversations WHERE origin='poll') AS pilot_conversations`);
  process.stdout.write(JSON.stringify(result.rows[0], null, 2) + "\n");
} finally {
  await pool.end();
}
