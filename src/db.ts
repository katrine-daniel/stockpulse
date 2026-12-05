import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = DatabaseSync;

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

export const SCHEMA_VERSION = MIGRATIONS.at(-1)!.version;

export function migrate(db: DB) {
  const { user_version: current } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    tx(db, () => {
      db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
}

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
  migrate(db);
  return db;
}

/** Runs fn in a write transaction; rolls back if it throws. Calls don't nest. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
