// API security: rate limits (429 with Retry-After), security headers on every kind of response,
// stricter request checks and 500s that never leak internals.
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "../src/db/index.ts";
import { openTestDb } from "./helpers/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp, DEFAULT_RATE_LIMITS, SECURITY_HEADERS, type AppOptions } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";

const START = Date.parse("2026-12-06T10:00:00Z");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let db: Database | undefined;
let app: ReturnType<typeof buildApp> | undefined;

async function start(opts: AppOptions = {}) {
  const fresh = await openTestDb();
  await seed(fresh, START);
  (await fresh.run("UPDATE inventory SET qty = 20 WHERE store_id = 's1' AND product_id = 'p01'"));
  db = fresh;
  app = buildApp(fresh, { now: () => START, sweepMs: 0, cleanupMs: 0, ...opts });
  return app;
}
afterEach(async () => {
  await app?.close();
  await db?.close();
  app = undefined;
  db = undefined;
});

const login = (remoteAddress = "127.0.0.1") =>
  app!.inject({ method: "POST", url: "/api/auth/login", remoteAddress, payload: { email: "nobody@stockpulse.demo", password: "wrong-password" } });
const reserve = (key: string) =>
  app!.inject({ method: "POST", url: "/api/reservations", headers: { "idempotency-key": key }, payload: { storeId: "s1", productId: "p01", qty: 1 } });

function assertRateLimited(res: Awaited<ReturnType<typeof login>>, limit: number) {
  assert.equal(res.statusCode, 429, res.body);
  const body = res.json();
  assert.equal(body.error.code, "rate_limited");
  assert.match(body.error.message, /Too many requests/);
  assert.equal(body.error.details.limit, limit);
  assert.ok(body.error.details.retryAfterSeconds > 0);
  assert.ok(Number(res.headers["retry-after"]) > 0, "Retry-After header");
  assert.equal(res.headers["x-ratelimit-remaining"], "0");
  assert.equal(res.headers["x-content-type-options"], "nosniff", "a 429 still has the security headers");
}

describe("rate limits", () => {
  test("sensible defaults: stricter for logins and writes than for everything else", () => {
    assert.deepEqual(DEFAULT_RATE_LIMITS, { global: 300, writes: 20, login: 10 });
  });

  test("login: after the limit, 429 rate_limited with Retry-After; other clients are not affected", async () => {
    await start({ rateLimit: { login: 3 } });
    for (let i = 0; i < 3; i++) assert.equal((await login()).statusCode, 401);
    const blocked = await login();
    assertRateLimited(blocked, 3);
    assert.ok(Number(blocked.headers["retry-after"]) > 60, "login window is 10 minutes");
    assert.equal((await login("10.0.0.2")).statusCode, 401, "a different IP still gets a normal answer");
  });

  test("reservations: stricter per-IP limit on POST, reads keep working", async () => {
    await start({ rateLimit: { writes: 2 } });
    assert.equal((await reserve("limit-key-001")).statusCode, 201);
    assert.equal((await reserve("limit-key-002")).statusCode, 201);
    assertRateLimited(await reserve("limit-key-003"), 2);
    assert.equal((await app!.inject({ url: "/api/reservations" })).statusCode, 200);
  });

  test("notifications: POST has the same stricter limit", async () => {
    await start({ rateLimit: { writes: 2 } });
    const sub = (productId: string) => app!.inject({ method: "POST", url: "/api/notifications", headers: { "x-client-id": "browser-limit-1" }, payload: { productId } });
    assert.equal((await sub("p01")).statusCode, 201);
    assert.equal((await sub("p02")).statusCode, 201);
    assertRateLimited(await sub("p03"), 2);
  });

  test("global limit on every route, but never on /health", async () => {
    await start({ rateLimit: { global: 5 } });
    for (let i = 0; i < 5; i++) assert.equal((await app!.inject({ url: "/api/stores" })).statusCode, 200);
    assertRateLimited(await app!.inject({ url: "/api/products" }), 5);
    for (let i = 0; i < 10; i++) assert.equal((await app!.inject({ url: "/health" })).statusCode, 200);
  });

  test("behind a proxy (trustProxy), each forwarded client IP has its own budget", async () => {
    await start({ rateLimit: { login: 1 }, trustProxy: true });
    const viaProxy = (ip: string) =>
      app!.inject({ method: "POST", url: "/api/auth/login", headers: { "x-forwarded-for": ip }, payload: { email: "nobody@stockpulse.demo", password: "wrong-password" } });
    assert.equal((await viaProxy("203.0.113.1")).statusCode, 401);
    assert.equal((await viaProxy("203.0.113.1")).statusCode, 429);
    assert.equal((await viaProxy("203.0.113.2")).statusCode, 401);
  });

  test("rateLimit: false turns limiting off", async () => {
    await start({ rateLimit: false });
    for (let i = 0; i < 12; i++) assert.equal((await login()).statusCode, 401);
  });
});

describe("security headers", () => {
  const assertHeaders = (res: { headers: Record<string, unknown> }) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers[name], value, name);
    assert.match(String(res.headers["x-request-id"]), UUID);
  };

  test("strict CSP and anti-framing headers on success, 400 and 404 responses", async () => {
    await start();
    assert.match(SECURITY_HEADERS["content-security-policy"], /default-src 'none'/);
    assert.match(SECURITY_HEADERS["content-security-policy"], /frame-ancestors 'none'/);
    assertHeaders(await app!.inject({ url: "/api/stores" }));
    assertHeaders(await app!.inject({ url: "/api/products/search?limit=0" }));
    assertHeaders(await app!.inject({ url: "/nope" }));
    assertHeaders(await app!.inject({ url: "/health" }));
  });

  test("every request gets its own id", async () => {
    await start();
    const a = await app!.inject({ url: "/health" });
    const b = await app!.inject({ url: "/health" });
    assert.notEqual(a.headers["x-request-id"], b.headers["x-request-id"]);
  });

  test("sign-in responses are never cached", async () => {
    await start();
    assert.equal((await login()).headers["cache-control"], "no-store");
  });

  test("HSTS only over HTTPS (as reported by the trusted proxy)", async () => {
    await start({ trustProxy: true });
    assert.equal((await app!.inject({ url: "/health" })).headers["strict-transport-security"], undefined);
    const https = await app!.inject({ url: "/health", headers: { "x-forwarded-proto": "https" } });
    assert.match(String(https.headers["strict-transport-security"]), /max-age=\d+/);
  });

  test("the live event stream has the headers too", async () => {
    await start();
    await app!.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app!.server.address() as { port: number };
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: ctrl.signal });
    assert.equal(res.status, 200);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, name);
    assert.match(res.headers.get("x-request-id") ?? "", UUID);
    ctrl.abort();
  });
});

describe("request validation", () => {
  test("unknown query parameters are rejected on routes that take none", async () => {
    await start();
    for (const url of ["/api/stores/s1?debug=1", "/api/reservations/ORD-1?x=1", "/api/notifications?all=true", "/api/auth/me?token=abc"]) {
      const res = await app!.inject({ url, headers: { "x-client-id": "browser-valid-1" } });
      assert.equal(res.statusCode, 400, url);
      assert.equal(res.json().error.code, "validation_error", url);
    }
  });

  test("too-large bodies and wrong content types get clear error codes", async () => {
    await start();
    const big = await app!.inject({ method: "POST", url: "/api/auth/login", headers: { "content-type": "application/json" }, payload: JSON.stringify({ email: "a@b.co", password: "x".repeat(40_000) }) });
    assert.equal(big.statusCode, 413);
    assert.equal(big.json().error.code, "payload_too_large");
    const xml = await app!.inject({ method: "POST", url: "/api/auth/login", headers: { "content-type": "application/xml" }, payload: "<login/>" });
    assert.equal(xml.statusCode, 415);
    assert.equal(xml.json().error.code, "unsupported_media_type");
  });

  test("404 messages don't echo very long paths", async () => {
    await start();
    const res = await app!.inject({ url: `/${"a".repeat(2000)}` });
    assert.equal(res.statusCode, 404);
    assert.ok(res.json().error.message.length < 300);
  });
});

describe("safe errors", () => {
  test("a database failure returns a generic 500 with a request id; details are only logged", async () => {
    const logs: string[] = [];
    await start({ logger: { level: "error", stream: { write: (line: string) => void logs.push(line) } } });
    await app!.ready();
    await db!.exec("DROP TABLE movements");
    const res = await app!.inject({ url: "/api/movements" });
    assert.equal(res.statusCode, 500);
    const body = res.json();
    assert.equal(body.error.code, "internal_error");
    assert.equal(body.error.message, "Something went wrong on our side. Please try again.");
    assert.equal(body.error.details.requestId, res.headers["x-request-id"]);
    assert.match(body.error.details.requestId, UUID);
    for (const leak of ["movements", "SQL", "no such table", "does not exist", "stack", ".ts", "    at "]) assert.ok(!res.body.includes(leak), `response must not contain "${leak}"`);
    assert.deepEqual(Object.keys(body), ["error"]);

    const logged = logs.map((l) => JSON.parse(l)).find((l) => l.msg === "unhandled error");
    assert.ok(logged, "the error is logged server-side");
    assert.equal(logged.requestId, body.error.details.requestId);
    assert.match(logged.err.message, /no such table: movements|relation "movements" does not exist/);
    assert.ok(logged.err.stack, "the stack stays in the server log");
  });

  test("unexpected 4xx errors from code we don't own get a generic message", async () => {
    await start();
    app!.get("/test/teapot", async () => {
      throw Object.assign(new Error("internal detail: SELECT * FROM users"), { statusCode: 418 });
    });
    const res = await app!.inject({ url: "/test/teapot" });
    assert.equal(res.statusCode, 418);
    assert.equal(res.json().error.code, "bad_request");
    assert.ok(!res.body.includes("SELECT"));
  });

  test("invalid JSON keeps Fastify's safe message", async () => {
    await start();
    const res = await app!.inject({ method: "POST", url: "/api/auth/login", headers: { "content-type": "application/json" }, payload: "{nope" });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "invalid_json");
  });
});

describe("configuration", () => {
  test("rate limits and trust proxy come from the environment and are validated", () => {
    assert.deepEqual(loadConfig({}).rateLimit, { global: 300, writes: 20, login: 10 });
    assert.equal(loadConfig({}).trustProxy, false);
    const c = loadConfig({ RATE_LIMIT_GLOBAL: "1000", RATE_LIMIT_WRITES: "0", RATE_LIMIT_LOGIN: "5", TRUST_PROXY: "true" });
    assert.deepEqual(c.rateLimit, { global: 1000, writes: 0, login: 5 });
    assert.equal(c.trustProxy, true);
    assert.equal(loadConfig({ TRUST_PROXY: "10.0.0.0/8" }).trustProxy, "10.0.0.0/8");
    assert.throws(() => loadConfig({ RATE_LIMIT_LOGIN: "-1" }), /RATE_LIMIT_LOGIN/);
    assert.throws(() => loadConfig({ RATE_LIMIT_GLOBAL: "lots" }), /RATE_LIMIT_GLOBAL/);
  });
});
