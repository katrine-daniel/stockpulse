/**
 * The small async database interface the services use. Two adapters implement it: SQLite
 * (node:sqlite, the default for local development and tests) and PostgreSQL (node-postgres, for
 * free hosted databases such as Neon or Supabase).
 *
 * SQL is written once for both: `?` placeholders (converted to $1, $2 … for PostgreSQL),
 * `RETURNING` instead of last-insert ids, `ON CONFLICT DO NOTHING` instead of `INSERT OR IGNORE`
 * and `CASE WHEN` instead of boolean sums.
 */
export type Param = string | number | null;

export interface RunResult<T = Record<string, unknown>> {
  /** Rows changed by an INSERT, UPDATE or DELETE. */
  changes: number;
  /** Rows from a `RETURNING` clause (empty without one). */
  rows: T[];
}

export interface Queryable {
  /** Every row of a query. */
  all<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T[]>;
  /** The first row, or undefined. */
  get<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T | undefined>;
  /** A write; returns the number of changed rows and any RETURNING rows. */
  run<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<RunResult<T>>;
  /** One or more statements without parameters (schema changes, bulk deletes). */
  exec(sql: string): Promise<void>;
}

export type DatabaseKind = "sqlite" | "postgres";

export interface Database extends Queryable {
  readonly kind: DatabaseKind;
  /**
   * Runs fn in one transaction: committed if it resolves, rolled back if it throws. Every query
   * made on this database while fn runs (including in functions it calls) goes into the
   * transaction automatically. A transaction started inside another one joins it.
   */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
