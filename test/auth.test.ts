// Sign-in and role-based access: hashing, tokens, 401/403 and admin vs retailer scope.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqlite, SCHEMA_VERSION, type Database } from "../src/db/index.ts";
import { openTestDb } from "./helpers/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";
import { DEMO_ADMIN_EMAIL, demoRetailerEmail, hashPassword, seedDemoUsers, verifyPassword } from "../src/auth.ts";
import { loadConfig } from "../src/config.ts";

const START = Date.parse("2026-12-04T10:00:00Z");
const PASSWORD = "demo-pass-for-tests";
let clock = START;
let db: Database;
let app: ReturnType<typeof buildApp>;

const invId = async (store: string, product: string) =>
  ((await db.get("SELECT id FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { id: number }).id;
const qtyOf = async (store: string, product: string) =>
  ((await db.get("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { qty: number }).qty;

async function login(email: string, password = PASSWORD) {
  return app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
}
async function tokenOf(email: string) {
  const res = await login(email);
  assert.equal(res.statusCode, 200, res.body);
  return { authorization: `Bearer ${res.json().data.token}` };
}
const restock = (id: number, headers: Record<string, string> = {}) =>
  app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers, payload: { delta: 5, reason: "restock" } });
const reserve = (key: string, body: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": key, ...headers }, payload: body });

// One database for the whole file (scrypt is deliberately slow); each test resets the clock.
before(async () => {
  db = await openTestDb();
  await seed(db, START);
  await seedDemoUsers(db, PASSWORD, START);
  // One app for the whole file signs in many times, so rate limits are off (see security.test.ts).
  app = buildApp(db, { now: () => clock, sweepMs: 0, auth: { secret: "a-test-secret-that-is-long-enough", ttlMinutes: 60 }, rateLimit: false });
});
after(async () => {
  await app.close();
  await db.close();
});
beforeEach(() => {
  clock = START;
});

describe("passwords", () => {
  test("hashes are salted scrypt, never the plain password", () => {
    const a = hashPassword("correct horse");
    const b = hashPassword("correct horse");
    assert.match(a, /^scrypt\$16384\$8\$1\$[\w-]+\$[\w-]+$/);
    assert.notEqual(a, b, "a fresh salt each time");
    assert.ok(!a.includes("correct horse"));
    assert.equal(verifyPassword("correct horse", a), true);
    assert.equal(verifyPassword("correct horsE", a), false);
    assert.equal(verifyPassword("x", "not-a-hash"), false);
  });

  test("demo accounts are stored hashed, one admin and one retailer per store, idempotently", async () => {
    const rows = (await db.all("SELECT email, password_hash, role, store_id FROM users ORDER BY id")) as { email: string; password_hash: string; role: string; store_id: string | null }[];
    assert.equal(rows.length, 6);
    assert.deepEqual([rows[0].email, rows[0].role, rows[0].store_id], [DEMO_ADMIN_EMAIL, "admin", null]);
    assert.deepEqual(rows.slice(1).map((r) => [r.email, r.store_id]), ["s1", "s2", "s3", "s4", "s5"].map((s) => [demoRetailerEmail(s), s]));
    assert.ok(rows.every((r) => r.password_hash.startsWith("scrypt$") && !r.password_hash.includes(PASSWORD)));
    assert.deepEqual(await seedDemoUsers(db, PASSWORD, START), { accounts: 6, created: 0, updated: 0 });
  });
});

describe("login", () => {
  test("correct credentials return a token and the user, without the hash", async () => {
    const res = await login(` ${DEMO_ADMIN_EMAIL.toUpperCase()} `);
    assert.equal(res.statusCode, 200);
    const d = res.json().data;
    assert.equal(d.tokenType, "Bearer");
    assert.equal(d.user.email, DEMO_ADMIN_EMAIL);
    assert.equal(d.user.role, "admin");
    assert.equal(Date.parse(d.expiresAt) - START, 60 * 60_000);
    assert.ok(!res.body.includes("scrypt"));
    const me = await app.inject({ url: "/api/auth/me", headers: { authorization: `Bearer ${d.token}` } });
    assert.equal(me.json().data.email, DEMO_ADMIN_EMAIL);
  });

  test("a wrong password and an unknown email get the same generic 401", async () => {
    const wrong = await login(DEMO_ADMIN_EMAIL, "not-the-password");
    const unknown = await login("nobody@stockpulse.demo");
    for (const r of [wrong, unknown]) {
      assert.equal(r.statusCode, 401);
      assert.equal(r.json().error.code, "invalid_credentials");
      assert.equal(r.json().error.message, "Email or password is incorrect.");
    }
    assert.equal((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: DEMO_ADMIN_EMAIL } })).statusCode, 400);
  });

  test("missing, tampered and expired tokens are 401", async () => {
    assert.equal((await app.inject("/api/auth/me")).json().error.code, "unauthorized");
    const { authorization } = await tokenOf(demoRetailerEmail("s1"));
    const [body, sig] = authorization.slice(7).split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), role: "admin", storeId: null })).toString("base64url");
    for (const bad of [`Bearer ${forged}.${sig}`, "Bearer abc", "Basic abc", `Bearer ${body}.${sig}x`]) {
      const res = await app.inject({ url: "/api/auth/me", headers: { authorization: bad } });
      assert.equal(res.statusCode, 401, bad);
      assert.equal(res.json().error.code, "unauthorized");
    }
    clock = START + 61 * 60_000;
    const expired = await app.inject({ url: "/api/auth/me", headers: { authorization } });
    assert.equal(expired.statusCode, 401);
    assert.match(expired.json().error.message, /expired/);
  });

  test("a token from another server secret is rejected", async () => {
    const other = buildApp(db, { now: () => clock, sweepMs: 0, auth: { secret: "some-other-secret-also-long-enough" } });
    const { authorization } = await tokenOf(DEMO_ADMIN_EMAIL);
    assert.equal((await other.inject({ url: "/api/auth/me", headers: { authorization } })).statusCode, 401);
    await other.close();
  });
});

describe("role-based access", () => {
  test("stock changes need a sign-in", async () => {
    const id = await invId("s1", "p01");
    const before = await qtyOf("s1", "p01");
    const res = await restock(id);
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, "unauthorized");
    assert.equal(await qtyOf("s1", "p01"), before, "nothing changed");
  });

  test("a retailer manages their own store only; an admin manages all", async () => {
    const s1 = await tokenOf(demoRetailerEmail("s1"));
    assert.equal((await restock(await invId("s1", "p03"), s1)).statusCode, 200);
    const other = await restock(await invId("s2", "p03"), s1);
    assert.equal(other.statusCode, 403);
    assert.equal(other.json().error.code, "forbidden");

    const admin = await tokenOf(DEMO_ADMIN_EMAIL);
    for (const s of ["s1", "s2", "s5"]) assert.equal((await restock(await invId(s, "p04"), admin)).statusCode, 200, s);
  });

  test("reservation status changes follow the same rules", async () => {
    (await db.run("UPDATE inventory SET qty = 10 WHERE store_id = 's3' AND product_id = 'p06'"));
    const id = (await reserve("auth-res-001", { storeId: "s3", productId: "p06", qty: 1 }, { "x-client-id": "shopper-auth-1" })).json().data.id;
    const patch = (headers: Record<string, string>) => app.inject({ method: "PATCH", url: `/api/reservations/${id}`, headers, payload: { status: "Ready" } });
    assert.equal((await patch({ "x-client-id": "shopper-auth-1" })).statusCode, 401, "shoppers can't mark their own order ready");
    assert.equal((await patch(await tokenOf(demoRetailerEmail("s1")))).statusCode, 403);
    const ok = await patch(await tokenOf(demoRetailerEmail("s3")));
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().data.status, "Ready");
  });

  test("shoppers cancel their own reservations; others need a retailer sign-in for that store", async () => {
    (await db.run("UPDATE inventory SET qty = 10 WHERE store_id = 's2' AND product_id = 'p09'"));
    const shopper = { "x-client-id": "shopper-auth-2" };
    const mk = async (key: string) => (await reserve(key, { storeId: "s2", productId: "p09", qty: 1 }, shopper)).json().data.id as string;
    const cancel = (id: string, headers: Record<string, string>) => app.inject({ method: "DELETE", url: `/api/reservations/${id}`, headers });

    const a = await mk("auth-cancel-1");
    assert.equal((await cancel(a, { "x-client-id": "someone-else-99" })).statusCode, 401);
    assert.equal((await cancel(a, {})).statusCode, 401);
    assert.equal((await cancel(a, await tokenOf(demoRetailerEmail("s4")))).statusCode, 403);
    assert.equal((await cancel(a, shopper)).statusCode, 200, "the owner");

    const b = await mk("auth-cancel-2");
    assert.equal((await cancel(b, await tokenOf(demoRetailerEmail("s2")))).statusCode, 200, "the store's retailer");
    const c = await mk("auth-cancel-3");
    assert.equal((await cancel(c, await tokenOf(DEMO_ADMIN_EMAIL))).statusCode, 200, "an admin");
    assert.equal(await qtyOf("s2", "p09"), 10);
  });

  test("CORS lets the browser send the Authorization header", async () => {
    const res = await app.inject({ method: "OPTIONS", url: "/api/inventory/1", headers: { origin: "http://localhost:5173", "access-control-request-method": "PATCH", "access-control-request-headers": "authorization,content-type" } });
    assert.match(String(res.headers["access-control-allow-headers"]), /Authorization/);
  });
});

describe("setup", () => {
  // SQLite only: PostgreSQL databases start at the current schema (schema_migrations).
  test("a SQLite database from before accounts existed upgrades and keeps its data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "stockpulse-auth-"));
    const file = join(dir, "old.db");
    try {
      let old = openSqlite(file);
      await seed(old, START);
      await old.run("UPDATE inventory SET qty = 77 WHERE store_id = 's1' AND product_id = 'p01'");
      await old.exec("DROP TABLE users; PRAGMA user_version = 1;"); // what a Day 1 database looks like
      await old.close();

      old = openSqlite(file);
      assert.equal((await old.get<{ user_version: number }>("PRAGMA user_version"))!.user_version, SCHEMA_VERSION);
      assert.equal((await old.get<{ qty: number }>("SELECT qty FROM inventory WHERE store_id = 's1' AND product_id = 'p01'"))!.qty, 77);
      assert.equal((await seedDemoUsers(old, PASSWORD)).created, 6);
      await old.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("config: token lifetime, secret length and demo password", () => {
    const c = loadConfig({});
    assert.equal(c.tokenTtlMinutes, 120);
    assert.equal(c.authSecret, null);
    assert.equal(c.demoPassword, "stockpulse-demo");
    assert.throws(() => loadConfig({ AUTH_SECRET: "short" }), /AUTH_SECRET/);
    assert.throws(() => loadConfig({ TOKEN_TTL_MINUTES: "0" }), /TOKEN_TTL_MINUTES/);
    assert.equal(loadConfig({ TOKEN_TTL_MINUTES: "30", AUTH_SECRET: "x".repeat(32) }).tokenTtlMinutes, 30);
  });
});
