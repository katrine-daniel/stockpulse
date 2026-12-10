/**
 * Database entry point: PostgreSQL when DATABASE_URL is set, otherwise SQLite at DB_PATH.
 * See types.ts for the interface and the SQL rules both adapters share.
 */
import { openSqlite, SQLITE_SCHEMA_VERSION } from "./sqlite.ts";
import { openPostgres, PG_SCHEMA_VERSION, type PostgresOptions } from "./postgres.ts";
import type { Database } from "./types.ts";

export type { Database, DatabaseKind, Param, Queryable, RunResult } from "./types.ts";
export { openSqlite, SqliteDatabase } from "./sqlite.ts";
export { openPostgres, PostgresDatabase, toPgPlaceholders } from "./postgres.ts";

if (SQLITE_SCHEMA_VERSION !== PG_SCHEMA_VERSION) throw new Error("SQLite and PostgreSQL migrations are out of step.");

/** The schema version both adapters migrate to. */
export const SCHEMA_VERSION = SQLITE_SCHEMA_VERSION;

export async function openDatabase(opts: { databaseUrl?: string | null; dbPath: string }, pg: PostgresOptions = {}): Promise<Database> {
  return opts.databaseUrl ? openPostgres(opts.databaseUrl, pg) : openSqlite(opts.dbPath);
}

/** True for a duplicate key on a UNIQUE or PRIMARY KEY column, on either database. */
export function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  return code === "23505" || /UNIQUE constraint failed/.test(err.message);
}
