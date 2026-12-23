import { readFile, readdir } from "node:fs/promises";
import { pool } from "./pool.ts";

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(784031)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const directory = new URL("./", import.meta.url);
  const files = (await readdir(directory)).filter(file => /^\d+_.*\.sql$/.test(file)).sort();
  for (const file of files) {
    const name = file.replace(/\.sql$/, "");
    const existing = await client.query("SELECT name FROM schema_migrations WHERE name = $1", [name]);
    if (!existing.rowCount) {
      await client.query(await readFile(new URL(file, directory), "utf8"));
      await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [name]);
    }
  }
  await client.query("COMMIT");
  process.stdout.write("Database migrations applied.\n");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
