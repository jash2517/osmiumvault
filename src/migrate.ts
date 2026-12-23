import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
const pool = new pg.Pool({ connectionString });
const db = await pool.connect();
try {
  await db.query("BEGIN");
  await db.query("SELECT pg_advisory_xact_lock(84623019)");
  await db.query("CREATE SCHEMA IF NOT EXISTS vault_migrations");
  await db.query("REVOKE ALL ON SCHEMA vault_migrations FROM PUBLIC");
  await db.query("CREATE TABLE IF NOT EXISTS vault_migrations.applied (name text PRIMARY KEY)");
  const { rows: [target] } = await db.query<{ core_applied: boolean; app_schema: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM vault_migrations.applied WHERE name = '001_core.sql') AS core_applied,
            to_regclass('osmiumvault.memories') IS NOT NULL AS app_schema`
  );
  if (target.core_applied && !target.app_schema) {
    throw new Error("Migration history exists without osmiumvault.memories. Use a fresh database or plan a data transfer from the legacy OsmiumVault schema. No existing schema was modified.");
  }
  const directory = new URL("../migrations/", import.meta.url);
  const applied: string[] = [];
  for (const name of (await readdir(directory)).filter(name => name.endsWith(".sql")).sort()) {
    const previous = await db.query("SELECT 1 FROM vault_migrations.applied WHERE name = $1", [name]);
    if (previous.rowCount) continue;
    await db.query(await readFile(new URL(name, directory), "utf8"));
    await db.query("INSERT INTO vault_migrations.applied VALUES ($1)", [name]);
    applied.push(name);
  }
  await db.query("COMMIT");
  for (const name of applied) console.log("Applied", name);
  if (applied.length === 0) console.log("OsmiumVault migrations are up to date.");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  db.release();
  await pool.end();
}
