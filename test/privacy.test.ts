// Privacy and data hygiene: who sees reservation details, stricter input checks, the expiry
// sweeper and the cleanup of old data.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { openDb, type DB } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";
import { maskName } from "../src/privacy.ts";

const START = Date.parse("2026-12-05T10:00:00Z");
const DAY = 86_400_000;
let clock = START;
let db: DB;
let app: ReturnType<typeof buildApp>;

const qtyOf = (store: string, product: string) =>
  (db.prepare("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?").get(store, product) as { qty: number }).qty;
const setQty = (store: string, product: string, qty: number) =>
  db.prepare("UPDATE inventory SET qty = ? WHERE store_id = ? AND product_id = ?").run(qty, store, product);
const reserve = (key: string, body: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": key, ...headers }, payload: body });

/** Accounts without the slow scrypt step: these tests sign tokens directly and never log in. */
function addAccounts() {
  const add = db.prepare("INSERT INTO users (email, password_hash, role, store_id, created_at) VALUES (?, 'unused-in-these-tests', ?, ?, ?)");
  add.run("admin@stockpulse.demo", "admin", null, new Date(START).toISOString());
  for (const s of ["s1", "s2"]) add.run(`retailer.${s}@stockpulse.demo`, "retailer", s, new Date(START).toISOString());
}

/** Authorization header for the admin or the retailer of `storeId`. */
const as = (who: "admin" | string) => {
  const email = who === "admin" ? "admin@stockpulse.demo" : `retailer.${who}@stockpulse.demo`;
  const u = db.prepare("SELECT id, role, store_id FROM users WHERE email = ?").get(email) as { id: number; role: "admin" | "retailer"; store_id: string | null };
  return { authorization: `Bearer ${app.auth.issue({ id: u.id, email, role: u.role, storeId: u.store_id }).token}` };
};

const SHOPPER = { "x-client-id": "browser-privacy-1" };

beforeEach(() => {
  clock = START;
  db = openDb(":memory:");
  seed(db, START);
  addAccounts();
  app = buildApp(db, { now: () => clock, sweepMs: 0, cleanupMs: 0 });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function riyasReservation() {
  setQty("s1", "p07", 10);
  const res = await reserve("privacy-key-1", { storeId: "s1", productId: "p07", qty: 1, customer: "  Riya Sharma  ", pickupSlot: " Today 5–6 pm " }, SHOPPER);
  assert.equal(res.statusCode, 201, res.body);
  return res.json().data as { id: string; customer: string; pickupCode: string; pickupSlot: string; redacted: boolean };
}

describe("reservation privacy", () => {
  test("names are shortened to one letter", () => {
    assert.equal(maskName("riya sharma"), "R***");
    assert.equal(maskName("  "), "***");
  });

  test("the shopper who reserved sees everything, trimmed; the public sees a masked view", async () => {
    const mine = await riyasReservation();
    assert.equal(mine.customer, "Riya Sharma");
    assert.equal(mine.pickupSlot, "Today 5–6 pm");
    assert.match(mine.pickupCode, /^SP-\d{4}$/);
    assert.equal(mine.redacted, false);

    const own = (await app.inject({ url: `/api/reservations/${mine.id}`, headers: SHOPPER })).json().data;
    assert.equal(own.customer, "Riya Sharma");

    const pub = (await app.inject(`/api/reservations/${mine.id}`)).json().data;
    assert.equal(pub.customer, "R***");
    assert.equal(pub.pickupCode, "SP-****");
    assert.equal(pub.redacted, true);
    assert.equal(pub.mine, false);

    const list = await app.inject({ url: "/api/reservations", headers: { "x-client-id": "someone-else-42" } });
    const row = list.json().data.find((r: { id: string }) => r.id === mine.id);
    assert.equal(row.customer, "R***");
    assert.ok(!/clientId|client_id|browser-privacy-1/.test(list.body), "no client id is ever returned");
    assert.ok(!list.body.includes("Riya"), "the full name is not in the public list");
  });

  test("a retailer of that store and an admin see details; another store's retailer and a bad token don't", async () => {
    const r = await riyasReservation();
    const view = async (headers: Record<string, string>) => (await app.inject({ url: `/api/reservations/${r.id}`, headers })).json().data;
    assert.equal((await view(as("s1"))).customer, "Riya Sharma");
    assert.equal((await view(as("admin"))).pickupCode, r.pickupCode);
    assert.equal((await view(as("s2"))).customer, "R***");
    const bad = await app.inject({ url: `/api/reservations/${r.id}`, headers: { authorization: "Bearer not.a-token" } });
    assert.equal(bad.statusCode, 200, "reads never fail on a bad token; they show the public view");
    assert.equal(bad.json().data.customer, "R***");

    const list = (await app.inject({ url: "/api/reservations?storeId=s1", headers: as("s1") })).json().data;
    assert.equal(list.find((x: { id: string }) => x.id === r.id).customer, "Riya Sharma");
  });

  test("retailer actions return details to the retailer", async () => {
    const r = await riyasReservation();
    const ready = await app.inject({ method: "PATCH", url: `/api/reservations/${r.id}`, headers: as("s1"), payload: { status: "Ready" } });
    assert.equal(ready.json().data.customer, "Riya Sharma");
    const cancelled = await app.inject({ method: "DELETE", url: `/api/reservations/${r.id}`, headers: as("admin") });
    assert.equal(cancelled.json().data.customer, "Riya Sharma");
  });

  test("the live stream only carries the public view", async () => {
    setQty("s1", "p07", 10);
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as { port: number };
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events?clientId=browser-privacy-1`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    await reader.read(); // "retry:" preamble: the stream is connected
    await reserve("privacy-sse-1", { storeId: "s1", productId: "p07", qty: 1, customer: "Riya Sharma" }, SHOPPER);
    let text = "";
    const deadline = Date.now() + 3000;
    while (!text.includes('"type":"reservation"') && Date.now() < deadline) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    assert.ok(text.includes('"type":"reservation"'), "a reservation event arrived");
    assert.ok(text.includes('"customer":"R***"'));
    assert.ok(text.includes('"pickupCode":"SP-****"'));
    assert.ok(!text.includes("Riya") && !text.includes("browser-privacy-1"));
  });
});

describe("input validation", () => {
  test("unknown fields are rejected, not silently dropped", async () => {
    const body = await reserve("unknown-field-1", { storeId: "s1", productId: "p07", isAdmin: true });
    assert.equal(body.statusCode, 400);
    assert.equal(body.json().error.code, "validation_error");
    const query = await app.inject("/api/stores?debug=1");
    assert.equal(query.statusCode, 400);
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "a@b.co", password: "x", role: "admin" } });
    assert.equal(login.statusCode, 400);
  });

  test("text fields refuse control characters, markup and over-long values", async () => {
    setQty("s1", "p07", 10);
    assert.equal((await reserve("bad-name-01", { storeId: "s1", productId: "p07", customer: "Riya\u0000" })).statusCode, 400);
    assert.equal((await reserve("bad-name-02", { storeId: "s1", productId: "p07", customer: "<script>" })).statusCode, 400);
    assert.equal((await reserve("bad-name-03", { storeId: "s1", productId: "p07", customer: "x".repeat(41) })).statusCode, 400);
    assert.equal((await reserve("bad-slot-01", { storeId: "s1", productId: "p07", pickupSlot: "line\nbreak" })).statusCode, 400);
    const id = (db.prepare("SELECT id FROM inventory WHERE store_id = 's1' AND product_id = 'p07'").get() as { id: number }).id;
    const note = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: as("s1"), payload: { delta: 1, note: "<b>hi</b>" } });
    assert.equal(note.statusCode, 400);
    assert.equal(qtyOf("s1", "p07"), 10, "nothing was saved");
  });

  test("notes are trimmed, and a blank one falls back to the default", async () => {
    const id = (db.prepare("SELECT id FROM inventory WHERE store_id = 's1' AND product_id = 'p01'").get() as { id: number }).id;
    const a = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: as("s1"), payload: { delta: 2, note: "  Truck 3  " } });
    assert.equal(a.json().data.movement.note, "Truck 3");
    const b = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: as("s1"), payload: { delta: 2, reason: "restock", note: "   " } });
    assert.equal(b.json().data.movement.note, "Restock");
  });

  test("idempotency keys, emails and client ids must have a sane format", async () => {
    setQty("s1", "p07", 10);
    assert.equal((await reserve("key with spaces", { storeId: "s1", productId: "p07" })).json().error.code, "missing_idempotency_key");
    assert.equal((await reserve("x".repeat(101), { storeId: "s1", productId: "p07" })).statusCode, 400);
    assert.equal((await reserve("ok_key.01:a-b", { storeId: "s1", productId: "p07" })).statusCode, 201);
    const email = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "not-an-email", password: "whatever" } });
    assert.equal(email.statusCode, 400);
    assert.equal(email.json().error.code, "validation_error");
    assert.equal((await app.inject("/api/events?clientId=%3Cbad%3E")).statusCode, 400);
  });
});

describe("expiry sweeper", () => {
  test("the background timer releases expired holds without any request", async () => {
    await app.close();
    app = buildApp(db, { now: () => clock, sweepMs: 20, cleanupMs: 0, holdMinutes: 30 });
    setQty("s2", "p10", 4);
    const id = (await reserve("sweep-me-01", { storeId: "s2", productId: "p10", qty: 3 })).json().data.id;
    assert.equal(qtyOf("s2", "p10"), 1);
    clock = START + 31 * 60_000;
    await new Promise((r) => setTimeout(r, 120)); // no request in between: only the timer can do it
    assert.equal(qtyOf("s2", "p10"), 4);
    assert.equal((db.prepare("SELECT status FROM reservations WHERE id = ?").get(id) as { status: string }).status, "Expired");
    const releases = db.prepare("SELECT COUNT(*) AS n FROM movements WHERE reservation_id = ? AND type = 'release'").get(id) as { n: number };
    assert.equal(releases.n, 1, "released exactly once");
  });
});

describe("cleanup of old data", () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  function addReservation(id: string, status: string, updatedAt: number) {
    db.prepare("INSERT INTO reservations (id, pickup_code, store_id, customer, status, created_at, updated_at) VALUES (?, 'SP-1234', 's1', 'Test', ?, ?, ?)").run(id, status, iso(updatedAt), iso(updatedAt));
    db.prepare("INSERT INTO reservation_items (reservation_id, product_id, qty, price) VALUES (?, 'p01', 1, 10)").run(id);
  }

  test("removes old keys, movements and closed reservations, keeps everything recent or open", () => {
    db.exec("DELETE FROM movements; DELETE FROM reservation_items; DELETE FROM reservations; DELETE FROM idempotency_keys;");
    const key = db.prepare("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, 'h', 201, '{}', ?)");
    key.run("old-key-0001", iso(START - 25 * 3_600_000));
    key.run("new-key-0001", iso(START - 23 * 3_600_000));
    const mv = db.prepare("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after) VALUES (?, 's1', 'p01', 'sale', -1, 5)");
    mv.run(iso(START - 91 * DAY));
    mv.run(iso(START - 89 * DAY));
    addReservation("ORD-OLDCANC", "Cancelled", START - 31 * DAY);
    addReservation("ORD-OLDEXPD", "Expired", START - 40 * DAY);
    addReservation("ORD-NEWCANC", "Cancelled", START - 29 * DAY);
    addReservation("ORD-OLDDONE", "Completed", START - 60 * DAY);
    addReservation("ORD-OLDOPEN", "Reserved", START - 60 * DAY);

    const removed = app.services.cleanup();
    assert.deepEqual(removed, { idempotencyKeys: 1, movements: 1, reservations: 2, reservationItems: 2 });
    const ids = (db.prepare("SELECT id FROM reservations ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    assert.deepEqual(ids, ["ORD-NEWCANC", "ORD-OLDDONE", "ORD-OLDOPEN"]);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM reservation_items").get() as { n: number }).n, 3, "no orphaned items");
    assert.equal((db.prepare("SELECT key FROM idempotency_keys").get() as { key: string }).key, "new-key-0001");
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM movements").get() as { n: number }).n, 1);
    assert.deepEqual(app.services.cleanup(), { idempotencyKeys: 0, movements: 0, reservations: 0, reservationItems: 0 }, "running again removes nothing");
  });

  test("the cleanup queries use indexes", () => {
    const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("2026-01-01") as { detail: string }[]).map((r) => r.detail).join(" | ");
    assert.match(plan("DELETE FROM idempotency_keys WHERE created_at < ?"), /idempotency_keys_created/);
    assert.match(plan("SELECT id FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?"), /reservations_closed/);
    assert.match(plan("DELETE FROM movements WHERE at < ?"), /movements_at/);
  });

  test("it runs when the server starts", async () => {
    await app.close();
    db.prepare("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES ('stale-key-01', 'h', 201, '{}', ?)").run(iso(START - 2 * DAY));
    app = buildApp(db, { now: () => clock, sweepMs: 0 });
    await app.ready();
    assert.equal(db.prepare("SELECT 1 FROM idempotency_keys WHERE key = 'stale-key-01'").get(), undefined);
  });
});
