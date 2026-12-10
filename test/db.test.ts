// The database layer: both adapters (SQLite by default, PostgreSQL when TEST_DATABASE_URL is set)
// behave the same for the operations the services rely on.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { SCHEMA_VERSION, isUniqueViolation, toPgPlaceholders, type Database } from "../src/db/index.ts";
import { seed } from "../src/seed.ts";
import { DB_KIND, openTestDb, reopenableTestDb } from "./helpers/db.ts";

describe("SQL for both databases", () => {
  test("? placeholders become $1, $2 … outside quotes", () => {
    assert.equal(toPgPlaceholders("SELECT * FROM t WHERE a = ? AND b IN (?, ?)"), "SELECT * FROM t WHERE a = $1 AND b IN ($2, $3)");
    assert.equal(toPgPlaceholders(`SELECT '?' AS q, "odd?" FROM t WHERE x = ?`), `SELECT '?' AS q, "odd?" FROM t WHERE x = $1`);
    assert.equal(toPgPlaceholders("SELECT 'it''s ?' WHERE y = ?"), "SELECT 'it''s ?' WHERE y = $1");
  });

  test("duplicate keys are recognised from either database", () => {
    assert.equal(isUniqueViolation(Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" })), true);
    assert.equal(isUniqueViolation(new Error("UNIQUE constraint failed: idempotency_keys.key")), true);
    assert.equal(isUniqueViolation(new Error("something else")), false);
    assert.equal(isUniqueViolation("23505"), false);
  });
});

describe(`database adapter (${DB_KIND})`, () => {
  let db: Database;
  beforeEach(async () => {
    db = await openTestDb();
    await seed(db, Date.parse("2026-12-10T10:00:00Z"));
  });
  afterEach(async () => {
    await db.close();
  });

  test("reports its kind", () => {
    assert.equal(db.kind, DB_KIND);
  });

  test("run returns changed rows and RETURNING rows; counts and sums are numbers", async () => {
    const upd = await db.run("UPDATE inventory SET qty = qty + 1 WHERE store_id = ?", "s1");
    assert.equal(upd.changes, 30);
    assert.deepEqual(upd.rows, []);
    const ins = await db.run<{ id: number; note: string }>("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note) VALUES (?, 's1', 'p01', 'restock', 1, 1, ?) RETURNING id, note", "2026-12-10T10:00:00.000Z", "returned");
    assert.equal(ins.changes, 1);
    assert.equal(typeof ins.rows[0].id, "number");
    assert.equal(ins.rows[0].note, "returned");
    const agg = await db.get<{ n: number; total: number; stores: number }>("SELECT COUNT(*) AS n, SUM(qty) AS total, SUM(CASE WHEN qty > 0 THEN 1 ELSE 0 END) AS stores FROM inventory");
    assert.equal(agg!.n, 150);
    assert.equal(typeof agg!.total, "number");
    assert.equal(typeof agg!.stores, "number");
    assert.equal((await db.get("SELECT id FROM stores WHERE id = ?", "nope")), undefined);
  });

  test("ON CONFLICT DO NOTHING ignores duplicates", async () => {
    const add = () => db.run("INSERT INTO meta (key, value) VALUES ('k', 'v') ON CONFLICT DO NOTHING");
    assert.equal((await add()).changes, 1);
    assert.equal((await add()).changes, 0);
  });

  test("a failed transaction changes nothing; a nested one joins the outer one", async () => {
    const qty = async () => (await db.get<{ qty: number }>("SELECT qty FROM inventory WHERE store_id = 's2' AND product_id = 'p03'"))!.qty;
    const before = await qty();
    await assert.rejects(db.transaction(async () => {
      await db.run("UPDATE inventory SET qty = qty + 5 WHERE store_id = 's2' AND product_id = 'p03'");
      await db.transaction(async () => db.run("UPDATE inventory SET qty = qty + 5 WHERE store_id = 's2' AND product_id = 'p03'"));
      throw new Error("abort");
    }), /abort/);
    assert.equal(await qty(), before);
    await db.transaction(async () => {
      await db.run("UPDATE inventory SET qty = qty + 1 WHERE store_id = 's2' AND product_id = 'p03'");
      await db.transaction(async () => db.run("UPDATE inventory SET qty = qty + 1 WHERE store_id = 's2' AND product_id = 'p03'"));
    });
    assert.equal(await qty(), before + 2);
  });

  test("concurrent transactions don't see each other's half-done work", async () => {
    await db.run("UPDATE inventory SET qty = 0 WHERE store_id = 's3' AND product_id = 'p01'");
    // Each transaction takes a unit only if one is there, after an await in between: like a reservation.
    await db.run("UPDATE inventory SET qty = 10 WHERE store_id = 's3' AND product_id = 'p01'");
    const take = () => db.transaction(async () => {
      await new Promise((r) => setTimeout(r, 1));
      return (await db.run("UPDATE inventory SET qty = qty - 1 WHERE store_id = 's3' AND product_id = 'p01' AND qty >= 1")).changes;
    });
    const won = (await Promise.all(Array.from({ length: 25 }, take))).reduce((a, b) => a + b, 0);
    assert.equal(won, 10);
    assert.equal((await db.get<{ qty: number }>("SELECT qty FROM inventory WHERE store_id = 's3' AND product_id = 'p01'"))!.qty, 0);
  });
});

test(`migrations are recorded and not re-run when the database is opened again (${DB_KIND})`, async () => {
  const store = reopenableTestDb();
  try {
    let db = await store.open();
    await seed(db);
    if (db.kind === "postgres") {
      const rows = await db.all<{ version: number }>("SELECT version FROM schema_migrations ORDER BY version");
      assert.deepEqual(rows.map((r) => r.version), Array.from({ length: SCHEMA_VERSION }, (_, i) => i + 1));
    } else {
      assert.equal((await db.get<{ user_version: number }>("PRAGMA user_version"))!.user_version, SCHEMA_VERSION);
    }
    await db.close();
    db = await store.open();
    assert.equal((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM stores"))!.n, 5, "data kept");
    await db.close();
  } finally {
    await store.cleanup();
  }
});
