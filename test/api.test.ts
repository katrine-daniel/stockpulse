// API tests: every request goes through Fastify into a real database (SQLite in memory, or
// PostgreSQL when TEST_DATABASE_URL is set; see test/helpers/db.ts).
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "../src/db/index.ts";
import { DB_KIND, openTestDb, reopenableTestDb } from "./helpers/db.ts";
import { seed, seedIfEmpty } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";
import { DEMO_ADMIN_EMAIL, seedDemoUsers } from "../src/auth.ts";

const START = Date.parse("2026-12-03T10:00:00Z");
let clock = START;
let db: Database;
let app: ReturnType<typeof buildApp>;

async function fresh() {
  clock = START;
  db = await openTestDb();
  await seed(db, START);
  await seedDemoUsers(db, "test-demo-password", START);
  // Rate limits off here (500-request race test); they have their own tests in security.test.ts.
  app = buildApp(db, { now: () => clock, sweepMs: 0, holdMinutes: 120, corsOrigins: ["https://katrine-daniel.github.io"], rateLimit: false });
}

const qtyOf = async (store: string, product: string) =>
  ((await db.get("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { qty: number }).qty;
const invId = async (store: string, product: string) =>
  ((await db.get("SELECT id FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { id: number }).id;
const setQty = async (store: string, product: string, qty: number) =>
  (await db.run("UPDATE inventory SET qty = ? WHERE store_id = ? AND product_id = ?", qty, store, product));

/** Authorization header for the demo admin (all stores). */
const admin = async () => {
  const u = (await db.get("SELECT id, email, role, store_id FROM users WHERE email = ?", DEMO_ADMIN_EMAIL)) as { id: number; email: string; role: "admin"; store_id: null };
  return { authorization: `Bearer ${app.auth.issue({ id: u.id, email: u.email, role: u.role, storeId: u.store_id }).token}` };
};

const reserve = (key: string, body: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": key, ...headers }, payload: body });

beforeEach(fresh);
afterEach(async () => {
  await app.close();
  await db.close();
});

describe("system", () => {
  test("health reports the database and sample data", async () => {
    const res = await app.inject("/health");
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().data.status, "ok");
    assert.equal(res.json().data.dataKind, "sample");
    assert.equal(res.json().data.databaseType, DB_KIND);
    assert.doesNotMatch(res.body, /postgres(ql)?:\/\/|password/i, "never the connection URL");
  });

  test("OpenAPI docs are served at /docs from the route schemas", async () => {
    const spec = await app.inject("/docs/json");
    assert.equal(spec.statusCode, 200);
    const doc = spec.json();
    assert.match(doc.openapi, /^3\./);
    assert.equal(doc.info.title, "StockPulse API");
    assert.ok(doc.paths["/api/reservations"].post, "reservations documented");
    assert.ok(doc.paths["/api/inventory/{id}"].patch.security, "signed-in routes marked");
    assert.equal(doc.paths["/api/products/search"].get.tags[0], "Products");
    const ui = await app.inject("/docs/");
    assert.equal(ui.statusCode, 200);
    assert.match(String(ui.headers["content-type"]), /text\/html/);
    assert.equal(ui.headers["x-content-type-options"], "nosniff");
  });

  test("unknown routes and malformed JSON get the standard error shape", async () => {
    const missing = await app.inject("/api/does-not-exist");
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, "not_found");

    const bad = await app.inject({ method: "POST", url: "/api/reservations", headers: { "content-type": "application/json", "idempotency-key": "bad-json-1" }, payload: "{nope" });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error.code, "invalid_json");
  });

  test("CORS allows the GitHub Pages origin and nothing else", async () => {
    const yes = await app.inject({ url: "/api/stores", headers: { origin: "https://katrine-daniel.github.io" } });
    assert.equal(yes.headers["access-control-allow-origin"], "https://katrine-daniel.github.io");
    const no = await app.inject({ url: "/api/stores", headers: { origin: "https://evil.example" } });
    assert.equal(no.headers["access-control-allow-origin"], undefined);
  });
});

describe("products and stores", () => {
  test("search matches text and ranks name matches first", async () => {
    const res = await app.inject("/api/products/search?q=milk");
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().data[0].product.name, "Toned Milk");
  });

  test("search filters by category and in-stock, and sorts by distance", async () => {
    await setQty("s1", "p07", 0);
    const res = await app.inject("/api/products/search?category=dairy-eggs&inStock=true&lat=28.4951&lng=77.0888");
    const rows = res.json().data as { product: { id: string; category: string }; nearest: { storeId: string; distanceKm: number } }[];
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.product.category === "dairy-eggs" && r.nearest));
    assert.ok(!rows.some((r) => r.product.id === "p08"), "Greek yogurt is out everywhere");
    assert.notEqual(rows.find((r) => r.product.id === "p07")?.nearest.storeId, "s1", "s1 has no milk now");
    const near = (await app.inject("/api/products/search?q=eggs&lat=28.4951&lng=77.0888")).json().data[0];
    assert.equal(near.nearest.storeId, "s1", "Aravali Fresh Market is at those coordinates");
    assert.equal(near.nearest.distanceKm, 0);
  });

  test("search understands Hindi aliases and reports the match", async () => {
    const res = (await app.inject("/api/products/search?q=doodh")).json();
    assert.equal(res.data[0].product.name, "Toned Milk");
    assert.deepEqual(res.data[0].match, { alias: { word: "doodh", means: "milk" } });
    assert.equal(res.meta.didYouMean, null);
    const plain = (await app.inject("/api/products/search?q=milk")).json().data[0];
    assert.equal(plain.match, null, "a plain match has no alias or typo");
    assert.equal((await app.inject("/api/products/search?q=chawal&category=staples")).json().data[0].product.name, "Basmati Rice");
    assert.equal((await app.inject("/api/products/search?q=chawal&category=dairy-eggs")).json().data.length, 0);
  });

  test("search tolerates one-letter typos and suggests a fix when nothing matches", async () => {
    const typo = (await app.inject("/api/products/search?q=tomatos")).json().data[0];
    assert.equal(typo.product.name, "Hybrid Tomatoes");
    assert.deepEqual(typo.match, { typo: { word: "tomatos", fixed: "tomatoes" } });

    const none = (await app.inject("/api/products/search?q=mlik")).json();
    assert.equal(none.data.length, 0);
    assert.equal(none.meta.didYouMean, "milk");
    assert.equal((await app.inject("/api/products/search?q=zzqx")).json().meta.didYouMean, null);
    // A filter that hides real matches is not a typo: no suggestion.
    for (const s of ["s1", "s2", "s3", "s4", "s5"]) await setQty(s, "p08", 0);
    const hidden = (await app.inject("/api/products/search?q=greek&inStock=true")).json();
    assert.equal(hidden.data.length, 0);
    assert.equal(hidden.meta.didYouMean, null);
  });

  test("search keeps relevance order with aliases: exact name matches first", async () => {
    const rows = (await app.inject("/api/products/search?q=butter")).json().data as { product: { name: string } }[];
    assert.deepEqual(rows.slice(0, 2).map((r) => r.product.name), ["Butter Croissants", "Salted Butter"]);
    const makhan = (await app.inject("/api/products/search?q=makhan")).json().data as { product: { name: string } }[];
    assert.equal(makhan[0].product.name, "Butter Croissants");
    assert.ok(makhan.some((r) => r.product.name === "Salted Butter"));
  });

  test("search treats wildcards literally and validates location", async () => {
    assert.equal((await app.inject("/api/products/search?q=%25%25")).json().data.length, 0);
    const res = await app.inject("/api/products/search?lat=28.4");
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "invalid_location");
  });

  test("product and store lookups, with 404s", async () => {
    const p = (await app.inject("/api/products/p13?lat=28.45&lng=77.07")).json().data;
    assert.equal(p.name, "Butter Croissants");
    assert.equal(p.availability.length, 5);
    assert.equal((await app.inject("/api/products/nope")).statusCode, 404);
    assert.equal((await app.inject("/api/stores")).json().data.length, 5);
    assert.equal((await app.inject("/api/stores/s3")).json().data.inventory.length, 30);
    assert.equal((await app.inject("/api/stores/s9")).json().error.code, "not_found");
  });
});

describe("inventory", () => {
  test("setting a count and restocking update the row and record a movement", async () => {
    const id = await invId("s2", "p01");
    let res = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await admin(), payload: { qty: 7 } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().data.inventory.qty, 7);
    assert.equal(res.json().data.movement.type, "adjustment");
    res = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await admin(), payload: { delta: 20, reason: "restock" } });
    assert.equal(res.json().data.inventory.qty, 27);
    assert.equal(await qtyOf("s2", "p01"), 27);
    const moves = (await app.inject("/api/movements?productId=p01&storeId=s2")).json().data;
    assert.equal(moves[0].delta, 20);
  });

  test("stock can never go negative", async () => {
    await setQty("s1", "p02", 3);
    const res = await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s1", "p02")}`, headers: await admin(), payload: { delta: -5 } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "insufficient_stock");
    assert.equal(await qtyOf("s1", "p02"), 3);
    const neg = await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s1", "p02")}`, headers: await admin(), payload: { qty: -1 } });
    assert.equal(neg.statusCode, 400);
    assert.equal(neg.json().error.code, "validation_error");
  });

  test("invalid bodies, unknown rows and stale versions are rejected", async () => {
    const id = await invId("s1", "p03");
    assert.equal((await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await admin(), payload: { qty: 1, delta: 1 } })).statusCode, 400);
    assert.equal((await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await admin(), payload: {} })).statusCode, 400);
    assert.equal((await app.inject({ method: "PATCH", url: "/api/inventory/99999", headers: await admin(), payload: { qty: 1 } })).statusCode, 404);
    const stale = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await admin(), payload: { qty: 5, expectedVersion: 42 } });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, "version_conflict");
  });
});

describe("reservations", () => {
  test("a reservation takes stock off the shelf and records the hold", async () => {
    await setQty("s1", "p07", 10);
    const res = await reserve("happy-path-1", { storeId: "s1", productId: "p07", qty: 3, customer: "Riya" }, { "x-client-id": "browser-abc-123" });
    assert.equal(res.statusCode, 201);
    const r = res.json().data;
    assert.equal(r.status, "Reserved");
    assert.equal(r.total, 3 * 68);
    assert.equal(r.mine, true);
    assert.equal(Date.parse(r.expiresAt) - START, 120 * 60_000);
    assert.equal(await qtyOf("s1", "p07"), 7);
    const mine = (await app.inject({ url: "/api/reservations?mine=true", headers: { "x-client-id": "browser-abc-123" } })).json().data;
    assert.deepEqual(mine.map((x: { id: string }) => x.id), [r.id]);
  });

  test("not enough stock: 409 and nothing changes", async () => {
    await setQty("s1", "p07", 2);
    const res = await reserve("too-many-1", { storeId: "s1", productId: "p07", qty: 3 });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, "insufficient_stock");
    assert.equal(res.json().error.details.available, 2);
    assert.equal(await qtyOf("s1", "p07"), 2);
  });

  test("multi-item reservations are all-or-nothing", async () => {
    await setQty("s1", "p01", 10);
    await setQty("s1", "p02", 1);
    const res = await reserve("multi-item-1", { storeId: "s1", items: [{ productId: "p01", qty: 2 }, { productId: "p02", qty: 2 }] });
    assert.equal(res.statusCode, 409);
    assert.equal(await qtyOf("s1", "p01"), 10, "the first line was rolled back");
  });

  test("validation: key, quantity, store and product", async () => {
    const noKey = await app.inject({ method: "POST", url: "/api/reservations", payload: { storeId: "s1", productId: "p01" } });
    assert.equal(noKey.json().error.code, "missing_idempotency_key");
    assert.equal((await reserve("qty-6-xyz", { storeId: "s1", productId: "p01", qty: 6 })).statusCode, 400);
    assert.equal((await reserve("store-404x", { storeId: "s9", productId: "p01" })).statusCode, 404);
    assert.equal((await reserve("prod-404xx", { storeId: "s1", productId: "p99" })).statusCode, 404);
  });

  test("500 simultaneous requests for 50 units: exactly 50 succeed, stock ends at 0", async () => {
    await setQty("s3", "p05", 50);
    const results = await Promise.all(Array.from({ length: 500 }, (_, i) => reserve(`race-${i}-xxxx`, { storeId: "s3", productId: "p05", qty: 1 })));
    const won = results.filter((r) => r.statusCode === 201).length;
    const lost = results.filter((r) => r.statusCode === 409).length;
    assert.equal(won, 50);
    assert.equal(lost, 450);
    assert.equal(await qtyOf("s3", "p05"), 0);
    const held = (await db.get("SELECT COALESCE(SUM(i.qty), 0) AS n FROM reservation_items i JOIN reservations r ON r.id = i.reservation_id WHERE r.store_id = 's3' AND i.product_id = 'p05' AND r.status = 'Reserved'")) as { n: number };
    assert.equal(held.n, 50);
    const min = (await db.get("SELECT MIN(qty) AS m FROM inventory")) as { m: number };
    assert.ok(min.m >= 0, "no inventory row is negative");
  });

  test("duplicate requests with one Idempotency-Key create one reservation", async () => {
    await setQty("s2", "p10", 10);
    const body = { storeId: "s2", productId: "p10", qty: 2 };
    const [a, b, c] = await Promise.all([reserve("dup-key-001", body), reserve("dup-key-001", body), reserve("dup-key-001", body)]);
    const ids = new Set([a, b, c].map((r) => r.json().data.id));
    assert.equal(ids.size, 1);
    assert.equal([a, b, c].filter((r) => r.headers["idempotent-replayed"] === "true").length, 2);
    assert.equal(await qtyOf("s2", "p10"), 8);
    const reused = await reserve("dup-key-001", { ...body, qty: 1 });
    assert.equal(reused.statusCode, 422);
    assert.equal(reused.json().error.code, "idempotency_key_reused");
  });

  test("a failed attempt is replayed as a failure, even after restocking", async () => {
    await setQty("s2", "p11", 0);
    assert.equal((await reserve("fail-key-01", { storeId: "s2", productId: "p11" })).statusCode, 409);
    await setQty("s2", "p11", 5);
    assert.equal((await reserve("fail-key-01", { storeId: "s2", productId: "p11" })).statusCode, 409);
    assert.equal((await reserve("fail-key-02", { storeId: "s2", productId: "p11" })).statusCode, 201);
  });

  test("cancelling restores stock exactly once", async () => {
    await setQty("s4", "p12", 5);
    const shopper = { "x-client-id": "browser-cancel-1" };
    const id = (await reserve("cancel-me-1", { storeId: "s4", productId: "p12", qty: 4 }, shopper)).json().data.id;
    assert.equal(await qtyOf("s4", "p12"), 1);
    const del = await app.inject({ method: "DELETE", url: `/api/reservations/${id}`, headers: shopper });
    assert.equal(del.statusCode, 200);
    assert.equal(del.json().data.status, "Cancelled");
    assert.equal(await qtyOf("s4", "p12"), 5);
    const again = await app.inject({ method: "DELETE", url: `/api/reservations/${id}`, headers: shopper });
    assert.equal(again.statusCode, 409);
    assert.equal(await qtyOf("s4", "p12"), 5);
    assert.equal((await app.inject({ method: "DELETE", url: "/api/reservations/ORD-NOPE" })).statusCode, 404);
  });

  test("holds expire after the hold time and their stock comes back", async () => {
    await setQty("s5", "p14", 3);
    const id = (await reserve("expire-me-1", { storeId: "s5", productId: "p14", qty: 3 })).json().data.id;
    clock = START + 119 * 60_000;
    assert.equal((await app.inject(`/api/reservations/${id}`)).json().data.status, "Reserved");
    clock = START + 121 * 60_000;
    assert.equal((await app.inject(`/api/reservations/${id}`)).json().data.status, "Expired");
    assert.equal(await qtyOf("s5", "p14"), 3);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/reservations/${id}`, headers: await admin() })).statusCode, 409);
  });

  test("completed pickups can't be cancelled back onto the shelf", async () => {
    await setQty("s1", "p15", 4);
    const id = (await reserve("complete-1x", { storeId: "s1", productId: "p15", qty: 1 })).json().data.id;
    assert.equal((await app.inject({ method: "PATCH", url: `/api/reservations/${id}`, headers: await admin(), payload: { status: "Ready" } })).json().data.status, "Ready");
    assert.equal((await app.inject({ method: "PATCH", url: `/api/reservations/${id}`, headers: await admin(), payload: { status: "Completed" } })).json().data.status, "Completed");
    assert.equal((await app.inject({ method: "DELETE", url: `/api/reservations/${id}`, headers: await admin() })).statusCode, 409);
    assert.equal(await qtyOf("s1", "p15"), 3);
  });
});

describe("notifications and analytics", () => {
  test("a back-in-stock alert fires when stock returns", async () => {
    const h = { "x-client-id": "browser-alerts-1" };
    const sub = await app.inject({ method: "POST", url: "/api/notifications", headers: h, payload: { productId: "p08" } });
    assert.equal(sub.statusCode, 201);
    assert.equal(sub.json().data.notifiedAt, undefined);
    await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s2", "p08")}`, headers: await admin(), payload: { delta: 12, reason: "restock" } });
    const list = (await app.inject({ url: "/api/notifications", headers: h })).json().data;
    assert.equal(list[0].notifiedStoreId, "s2");
    assert.equal((await app.inject("/api/notifications")).statusCode, 400, "client id required");
  });

  test("analytics are computed from the database", async () => {
    const a = (await app.inject("/api/analytics?storeId=all")).json().data;
    const units = ((await db.get("SELECT SUM(qty) AS n FROM inventory")) as { n: number }).n;
    assert.equal(a.kpis.units, units);
    assert.equal(a.kpis.products, 30);
    assert.equal(a.salesByDay.length, 7);
    await setQty("s1", "p01", 0);
    const s1 = (await app.inject("/api/analytics/stockouts?storeId=s1")).json().data;
    assert.ok(s1.stockouts.some((x: { productId: string }) => x.productId === "p01"));
    assert.equal((await app.inject("/api/analytics?storeId=s9")).statusCode, 404);
  });
});

test("data survives a restart and isn't re-seeded", async () => {
  const store = reopenableTestDb();
  try {
    let fileDb = await store.open();
    await seedIfEmpty(fileDb, START);
    let fileApp = buildApp(fileDb, { now: () => START, sweepMs: 0 });
    const before = ((await fileDb.get("SELECT qty FROM inventory WHERE store_id = 's1' AND product_id = 'p10'")) as { qty: number }).qty;
    const id = (await fileApp.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": "persist-1x" }, payload: { storeId: "s1", productId: "p10", qty: 1 } })).json().data.id;
    await fileApp.close();
    await fileDb.close();

    fileDb = await store.open();
    assert.equal(await seedIfEmpty(fileDb, START), null, "already seeded: nothing replaced");
    fileApp = buildApp(fileDb, { now: () => START, sweepMs: 0 });
    assert.equal((await fileApp.inject(`/api/reservations/${id}`)).json().data.status, "Reserved");
    assert.equal(((await fileDb.get("SELECT qty FROM inventory WHERE store_id = 's1' AND product_id = 'p10'")) as { qty: number }).qty, before - 1);
    await fileApp.close();
    await fileDb.close();
  } finally {
    await store.cleanup();
  }
});
