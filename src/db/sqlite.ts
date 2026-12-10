/**
 * SQLite adapter (node:sqlite): the default database for local development and tests, no
 * service or account needed. node:sqlite is synchronous; this wraps it in the async Database
 * interface and runs transactions one at a time (a queue), so concurrent requests can't
 * interleave statements inside each other's transactions.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Database, Param, RunResult } from "./types.ts";

/**
 * Schema migrations, applied in order and tracked with SQLite's `user_version`.
 * Add a new entry to change the schema; never edit one that has shipped.
 */
const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: "full-stack schema",
    sql: `
      -- Tables from the first prototype (numeric ids, Bengaluru demo data) are replaced.
      DROP TABLE IF EXISTS order_items;
      DROP TABLE IF EXISTS orders;
      DROP TABLE IF EXISTS idempotency_keys;
      DROP TABLE IF EXISTS inventory;
      DROP TABLE IF EXISTS products;
      DROP TABLE IF EXISTS stores;

      CREATE TABLE stores (
        id        TEXT PRIMARY KEY,
        name      TEXT NOT NULL,
        area      TEXT NOT NULL,
        address   TEXT NOT NULL,
        lat       REAL NOT NULL,
        lng       REAL NOT NULL,
        hours     TEXT NOT NULL,
        is_sample INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE products (
        id            TEXT PRIMARY KEY,
        sku           TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        brand         TEXT NOT NULL,
        category      TEXT NOT NULL,
        unit          TEXT NOT NULL,
        price         INTEGER NOT NULL CHECK (price > 0),
        mrp           INTEGER NOT NULL CHECK (mrp >= price),
        description   TEXT NOT NULL,
        icon          TEXT NOT NULL,
        rating        REAL NOT NULL,
        reviews       INTEGER NOT NULL,
        reorder_level INTEGER NOT NULL CHECK (reorder_level >= 0)
      );
      CREATE INDEX products_category ON products (category);

      -- One row per store × product. qty can never go negative: the CHECK is the last line of
      -- defence; the conditional UPDATE in services.ts is the real guard.
      CREATE TABLE inventory (
        id         INTEGER PRIMARY KEY,
        store_id   TEXT NOT NULL REFERENCES stores (id),
        product_id TEXT NOT NULL REFERENCES products (id),
        qty        INTEGER NOT NULL CHECK (qty >= 0),
        version    INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE (store_id, product_id)
      );
      CREATE INDEX inventory_product ON inventory (product_id);

      CREATE TABLE reservations (
        id          TEXT PRIMARY KEY,
        pickup_code TEXT NOT NULL,
        store_id    TEXT NOT NULL REFERENCES stores (id),
        customer    TEXT NOT NULL,
        client_id   TEXT,
        channel     TEXT NOT NULL DEFAULT 'Pickup' CHECK (channel IN ('Pickup', 'In-store')),
        status      TEXT NOT NULL CHECK (status IN ('Reserved', 'Ready', 'Completed', 'Cancelled', 'Expired')),
        pickup_slot TEXT,
        created_at  TEXT NOT NULL,
        expires_at  TEXT,
        updated_at  TEXT NOT NULL,
        is_sample   INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX reservations_open ON reservations (status, expires_at);
      CREATE INDEX reservations_client ON reservations (client_id);
      CREATE INDEX reservations_store ON reservations (store_id, created_at);

      CREATE TABLE reservation_items (
        reservation_id TEXT NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
        product_id     TEXT NOT NULL REFERENCES products (id),
        qty            INTEGER NOT NULL CHECK (qty > 0),
        price          INTEGER NOT NULL,
        PRIMARY KEY (reservation_id, product_id)
      );

      -- First response for each Idempotency-Key, so a retried request gets the same answer.
      CREATE TABLE idempotency_keys (
        key           TEXT PRIMARY KEY,
        request_hash  TEXT NOT NULL,
        status_code   INTEGER NOT NULL,
        response_json TEXT NOT NULL,
        created_at    TEXT NOT NULL
      );

      -- Every stock change: sales, restocks, manual counts, reservations and released holds.
      CREATE TABLE movements (
        id             INTEGER PRIMARY KEY,
        at             TEXT NOT NULL,
        store_id       TEXT NOT NULL REFERENCES stores (id),
        product_id     TEXT NOT NULL REFERENCES products (id),
        type           TEXT NOT NULL CHECK (type IN ('sale', 'restock', 'adjustment', 'reservation', 'release')),
        delta          INTEGER NOT NULL,
        qty_after      INTEGER NOT NULL,
        note           TEXT,
        reservation_id TEXT
      );
      CREATE INDEX movements_at ON movements (at);
      CREATE INDEX movements_slot ON movements (product_id, store_id, at);

      -- Back-in-stock alerts per browser (client id), marked when a store has stock again.
      CREATE TABLE notifications (
        id                INTEGER PRIMARY KEY,
        client_id         TEXT NOT NULL,
        product_id        TEXT NOT NULL REFERENCES products (id),
        type              TEXT NOT NULL DEFAULT 'back_in_stock',
        created_at        TEXT NOT NULL,
        notified_at       TEXT,
        notified_store_id TEXT,
        UNIQUE (client_id, product_id, type)
      );

      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
  {
    version: 2,
    name: "retailer accounts",
    sql: `
      -- Sign-in accounts. Admins manage every store (store_id NULL); a retailer manages one store.
      -- Passwords are stored only as scrypt hashes with a per-user salt (see src/auth.ts).
      CREATE TABLE users (
        id            INTEGER PRIMARY KEY,
        email         TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role          TEXT NOT NULL CHECK (role IN ('admin', 'retailer')),
        store_id      TEXT REFERENCES stores (id),
        created_at    TEXT NOT NULL,
        CHECK ((role = 'admin' AND store_id IS NULL) OR (role = 'retailer' AND store_id IS NOT NULL))
      );
    `,
  },
  {
    version: 3,
    name: "cleanup indexes",
    sql: `
      -- For the cleanup job (Services.cleanup): old idempotency keys and old closed reservations.
      -- Old movements use the existing movements_at index.
      CREATE INDEX IF NOT EXISTS idempotency_keys_created ON idempotency_keys (created_at);
      CREATE INDEX IF NOT EXISTS reservations_closed ON reservations (status, updated_at);
    `,
  },
];

export const SQLITE_SCHEMA_VERSION = MIGRATIONS.at(-1)!.version;

const RETURNING = /\bRETURNING\b/i;

export class SqliteDatabase implements Database {
  readonly kind = "sqlite" as const;
  /** The underlying node:sqlite connection (SQLite-only tests use it for PRAGMA and query plans). */
  readonly raw: DatabaseSync;
  private readonly inTx = new AsyncLocalStorage<true>();
  /** Settles when the transaction holding the lock (and those queued before it) has finished. */
  private queue: Promise<void> = Promise.resolve();
  private locked = false;

  constructor(raw: DatabaseSync) {
    this.raw = raw;
  }

  /** Statements outside a transaction wait while another request's transaction is open. */
  private async ready() {
    if (this.inTx.getStore()) return;
    while (this.locked) await this.queue;
  }

  async all<T>(sql: string, ...params: Param[]): Promise<T[]> {
    await this.ready();
    return this.raw.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  async get<T>(sql: string, ...params: Param[]): Promise<T | undefined> {
    await this.ready();
    return this.raw.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
  }

  async run<T>(sql: string, ...params: Param[]): Promise<RunResult<T>> {
    await this.ready();
    const stmt = this.raw.prepare(sql);
    if (RETURNING.test(sql)) {
      const rows = stmt.all(...(params as SQLInputValue[])) as T[];
      return { changes: rows.length, rows };
    }
    return { changes: Number(stmt.run(...(params as SQLInputValue[])).changes), rows: [] };
  }

  async exec(sql: string) {
    await this.ready();
    this.raw.exec(sql);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inTx.getStore()) return fn();
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((r) => (release = r));
    await previous;
    this.locked = true;
    try {
      this.raw.exec("BEGIN IMMEDIATE");
      try {
        const result = await this.inTx.run(true, fn);
        this.raw.exec("COMMIT");
        return result;
      } catch (err) {
        this.raw.exec("ROLLBACK");
        throw err;
      }
    } finally {
      this.locked = false;
      release();
    }
  }

  async close() {
    await this.ready();
    if (this.raw.isOpen) this.raw.close();
  }
}

/** Applies pending migrations, tracked with SQLite's `user_version` (unchanged since Day 1, so old databases keep working). */
export function migrateSqlite(db: DatabaseSync) {
  const { user_version: current } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

/** Opens (or creates) a SQLite database file, or ":memory:", and brings its schema up to date. */
export function openSqlite(path: string): SqliteDatabase {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
  migrateSqlite(raw);
  return new SqliteDatabase(raw);
}
