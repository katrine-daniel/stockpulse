// Test databases. By default SQLite in memory: no services, accounts or keys needed.
// With TEST_DATABASE_URL set (CI's PostgreSQL job), the same API tests run against PostgreSQL,
// each database in its own throwaway schema so test files can run in parallel.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { openPostgres, openSqlite, type Database } from "../../src/db/index.ts";

export const PG_URL = process.env.TEST_DATABASE_URL?.trim() || null;
export const DB_KIND: Database["kind"] = PG_URL ? "postgres" : "sqlite";

const schemaName = () => `test_${process.pid}_${randomBytes(4).toString("hex")}`;

async function dropSchema(schema: string) {
  const pool = new pg.Pool({ connectionString: PG_URL!, max: 1 });
  try {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  } finally {
    await pool.end();
  }
}

/** A fresh, migrated, empty database. On PostgreSQL, closing it also drops its schema. */
export async function openTestDb(): Promise<Database> {
  if (!PG_URL) return openSqlite(":memory:");
  const schema = schemaName();
  const db = await openPostgres(PG_URL, { schema, onIdleError: () => {} });
  const close = db.close.bind(db);
  db.close = async () => {
    await close();
    await dropSchema(schema);
  };
  return db;
}

/**
 * A database that can be closed and opened again, for restart tests: a temporary SQLite file,
 * or a PostgreSQL schema that is kept until cleanup().
 */
export function reopenableTestDb() {
  if (!PG_URL) {
    const dir = mkdtempSync(join(tmpdir(), "stockpulse-"));
    const file = join(dir, "test.db");
    return { open: async (): Promise<Database> => openSqlite(file), cleanup: async () => rmSync(dir, { recursive: true, force: true }) };
  }
  const schema = schemaName();
  return { open: (): Promise<Database> => openPostgres(PG_URL, { schema, onIdleError: () => {} }), cleanup: () => dropSchema(schema) };
}
