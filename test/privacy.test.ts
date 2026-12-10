// Privacy and data hygiene: who sees reservation details, stricter input checks, the expiry
// sweeper and the cleanup of old data.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "../src/db/index.ts";
import { DB_KIND, openTestDb } from "./helpers/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";
import { maskName } from "../src/privacy.ts";

const START = Date.parse("2026-12-05T10:00:00Z");
const DAY = 86_400_000;
let clock = START;
let db: Database;
let app: ReturnType<typeof buildApp>;

const qtyOf = async (store: string, product: string) =>
  ((await db.get("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { qty: number }).qty;
const setQty = async (store: string, product: string, qty: number) =>
  (await db.run("UPDATE inventory SET qty = ? WHERE store_id = ? AND product_id = ?", qty, store, product));
const reserve = (key: string, body: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": key, ...headers }, payload: body });

/** Accounts without the slow scrypt step: these tests sign tokens directly and never log in. */
async function addAccounts() {
  const add = (email: string, role: string, storeId: string | null) =>
    db.run("INSERT INTO users (email, password_hash, role, store_id, created_at) VALUES (?, 'unused-in-these-tests', ?, ?, ?)", email, role, storeId, new Date(START).toISOString());
  await add("admin@stockpulse.demo", "admin", null);
  for (const s of ["s1", "s2"]) await add(`retailer.${s}@stockpulse.demo`, "retailer", s);
}

/** Authorization header for the admin or the retailer of `storeId`. */
const as = async (who: "admin" | string) => {
  const email = who === "admin" ? "admin@stockpulse.demo" : `retailer.${who}@stockpulse.demo`;
  const u = (await db.get("SELECT id, role, store_id FROM users WHERE email = ?", email)) as { id: number; role: "admin" | "retailer"; store_id: string | null };
  return { authorization: `Bearer ${app.auth.issue({ id: u.id, email, role: u.role, storeId: u.store_id }).token}` };
};

const SHOPPER = { "x-client-id": "browser-privacy-1" };

beforeEach(async () => {
  clock = START;
  db = await openTestDb();
  await seed(db, START);
  await addAccounts();
  app = buildApp(db, { now: () => clock, sweepMs: 0, cleanupMs: 0 });
});
afterEach(async () => {
  await app.close();
  await db.close();
});

async function riyasReservation() {
  await setQty("s1", "p07", 10);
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
    assert.equal((await view(await as("s1"))).customer, "Riya Sharma");
    assert.equal((await view(await as("admin"))).pickupCode, r.pickupCode);
    assert.equal((await view(await as("s2"))).customer, "R***");
    const bad = await app.inject({ url: `/api/reservations/${r.id}`, headers: { authorization: "Bearer not.a-token" } });
    assert.equal(bad.statusCode, 200, "reads never fail on a bad token; they show the public view");
    assert.equal(bad.json().data.customer, "R***");

    const list = (await app.inject({ url: "/api/reservations?storeId=s1", headers: await as("s1") })).json().data;
    assert.equal(list.find((x: { id: string }) => x.id === r.id).customer, "Riya Sharma");
  });

  test("retailer actions return details to the retailer", async () => {
    const r = await riyasReservation();
    const ready = await app.inject({ method: "PATCH", url: `/api/reservations/${r.id}`, headers: await as("s1"), payload: { status: "Ready" } });
    assert.equal(ready.json().data.customer, "Riya Sharma");
    const cancelled = await app.inject({ method: "DELETE", url: `/api/reservations/${r.id}`, headers: await as("admin") });
    assert.equal(cancelled.json().data.customer, "Riya Sharma");
  });

  test("the live stream only carries the public view", async () => {
    await setQty("s1", "p07", 10);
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
    await setQty("s1", "p07", 10);
    assert.equal((await reserve("bad-name-01", { storeId: "s1", productId: "p07", customer: "Riya\u0000" })).statusCode, 400);
    assert.equal((await reserve("bad-name-02", { storeId: "s1", productId: "p07", customer: "<script>" })).statusCode, 400);
    assert.equal((await reserve("bad-name-03", { storeId: "s1", productId: "p07", customer: "x".repeat(41) })).statusCode, 400);
    assert.equal((await reserve("bad-slot-01", { storeId: "s1", productId: "p07", pickupSlot: "line\nbreak" })).statusCode, 400);
    const id = ((await db.get("SELECT id FROM inventory WHERE store_id = 's1' AND product_id = 'p07'")) as { id: number }).id;
    const note = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await as("s1"), payload: { delta: 1, note: "<b>hi</b>" } });
    assert.equal(note.statusCode, 400);
    assert.equal(await qtyOf("s1", "p07"), 10, "nothing was saved");
  });

  test("notes are trimmed, and a blank one falls back to the default", async () => {
    const id = ((await db.get("SELECT id FROM inventory WHERE store_id = 's1' AND product_id = 'p01'")) as { id: number }).id;
    const a = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await as("s1"), payload: { delta: 2, note: "  Truck 3  " } });
    assert.equal(a.json().data.movement.note, "Truck 3");
    const b = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: await as("s1"), payload: { delta: 2, reason: "restock", note: "   " } });
    assert.equal(b.json().data.movement.note, "Restock");
  });

  test("idempotency keys, emails and client ids must have a sane format", async () => {
    await setQty("s1", "p07", 10);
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
    await setQty("s2", "p10", 4);
    const id = (await reserve("sweep-me-01", { storeId: "s2", productId: "p10", qty: 3 })).json().data.id;
    assert.equal(await qtyOf("s2", "p10"), 1);
    clock = START + 31 * 60_000;
    await new Promise((r) => setTimeout(r, 120)); // no request in between: only the timer can do it
    assert.equal(await qtyOf("s2", "p10"), 4);
    assert.equal(((await db.get("SELECT status FROM reservations WHERE id = ?", id)) as { status: string }).status, "Expired");
    const releases = (await db.get("SELECT COUNT(*) AS n FROM movements WHERE reservation_id = ? AND type = 'release'", id)) as { n: number };
    assert.equal(releases.n, 1, "released exactly once");
  });
});

describe("cleanup of old data", () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  async function addReservation(id: string, status: string, updatedAt: number) {
    (await db.run("INSERT INTO reservations (id, pickup_code, store_id, customer, status, created_at, updated_at) VALUES (?, 'SP-1234', 's1', 'Test', ?, ?, ?)", id, status, iso(updatedAt), iso(updatedAt)));
    (await db.run("INSERT INTO reservation_items (reservation_id, product_id, qty, price) VALUES (?, 'p01', 1, 10)", id));
  }

  test("removes old keys, movements and closed reservations, keeps everything recent or open", async () => {
    await db.exec("DELETE FROM movements; DELETE FROM reservation_items; DELETE FROM reservations; DELETE FROM idempotency_keys;");
    const key = (k: string, at: number) => db.run("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, 'h', 201, '{}', ?)", k, iso(at));
    await key("old-key-0001", START - 25 * 3_600_000);
    await key("new-key-0001", START - 23 * 3_600_000);
    const mv = (at: number) => db.run("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after) VALUES (?, 's1', 'p01', 'sale', -1, 5)", iso(at));
    await mv(START - 91 * DAY);
    await mv(START - 89 * DAY);
    await addReservation("ORD-OLDCANC", "Cancelled", START - 31 * DAY);
    await addReservation("ORD-OLDEXPD", "Expired", START - 40 * DAY);
    await addReservation("ORD-NEWCANC", "Cancelled", START - 29 * DAY);
    await addReservation("ORD-OLDDONE", "Completed", START - 60 * DAY);
    await addReservation("ORD-OLDOPEN", "Reserved", START - 60 * DAY);

    const removed = await app.services.cleanup();
    assert.deepEqual(removed, { idempotencyKeys: 1, movements: 1, reservations: 2, reservationItems: 2 });
    const ids = ((await db.all("SELECT id FROM reservations ORDER BY id")) as { id: string }[]).map((r) => r.id);
    assert.deepEqual(ids, ["ORD-NEWCANC", "ORD-OLDDONE", "ORD-OLDOPEN"]);
    assert.equal(((await db.get("SELECT COUNT(*) AS n FROM reservation_items")) as { n: number }).n, 3, "no orphaned items");
    assert.equal(((await db.get("SELECT key FROM idempotency_keys")) as { key: string }).key, "new-key-0001");
    assert.equal(((await db.get("SELECT COUNT(*) AS n FROM movements")) as { n: number }).n, 1);
    assert.deepEqual(await app.services.cleanup(), { idempotencyKeys: 0, movements: 0, reservations: 0, reservationItems: 0 }, "running again removes nothing");
  });

  test("the cleanup queries use indexes", async () => {
    if (DB_KIND === "postgres") {
      // A tiny test table is read sequentially whatever the indexes, so check they exist.
      const names = (await db.all<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()")).map((r) => r.indexname);
      for (const i of ["idempotency_keys_created", "reservations_closed", "movements_at"]) assert.ok(names.includes(i), i);
      return;
    }
    const plan = async (sql: string) => (await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, "2026-01-01")).map((r) => r.detail).join(" | ");
    assert.match(await plan("DELETE FROM idempotency_keys WHERE created_at < ?"), /idempotency_keys_created/);
    assert.match(await plan("SELECT id FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?"), /reservations_closed/);
    assert.match(await plan("DELETE FROM movements WHERE at < ?"), /movements_at/);
  });

  test("it runs when the server starts", async () => {
    await app.close();
    (await db.run("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES ('stale-key-01', 'h', 201, '{}', ?)", iso(START - 2 * DAY)));
    app = buildApp(db, { now: () => clock, sweepMs: 0 });
    await app.ready();
    assert.equal((await db.get("SELECT 1 FROM idempotency_keys WHERE key = 'stale-key-01'")), undefined);
  });
});
