// End-to-end API flows: the journeys the app depends on, run through real HTTP routes and a real
// database (SQLite, or PostgreSQL when TEST_DATABASE_URL is set).
// login → restock → shopper sees stock → reserve → cancel → stock restored, and the alert that
// fires on restock (checked on the live event stream too).
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "../src/db/index.ts";
import { openTestDb } from "./helpers/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";
import { DEMO_ADMIN_EMAIL, demoRetailerEmail, seedDemoUsers } from "../src/auth.ts";

const PASSWORD = "flow-test-password";
let db: Database;
let app: ReturnType<typeof buildApp>;

const shopper = { "x-client-id": "flow-shopper-0001" };
const otherShopper = { "x-client-id": "flow-shopper-0002" };

const qtyOf = async (store: string, product: string) =>
  ((await db.get("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { qty: number }).qty;
const invId = async (store: string, product: string) =>
  ((await db.get("SELECT id FROM inventory WHERE store_id = ? AND product_id = ?", store, product)) as { id: number }).id;

async function login(email: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PASSWORD } });
  assert.equal(res.statusCode, 200, res.body);
  return { authorization: `Bearer ${res.json().data.token}` };
}
/** What a shopper's app shows for one product: qty per store. */
async function shelf(productId: string) {
  const res = await app.inject({ url: `/api/inventory/${productId}`, headers: shopper });
  assert.equal(res.statusCode, 200);
  return Object.fromEntries((res.json().data as { storeId: string; qty: number }[]).map((r) => [r.storeId, r.qty]));
}

/** Opens the Server-Sent Events stream the browser uses and collects its events. */
async function openStream(baseUrl: string, clientId: string) {
  const ctrl = new AbortController();
  const res = await fetch(`${baseUrl}/api/events?clientId=${clientId}`, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const events: { type: string; [k: string]: unknown }[] = [];
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        let i;
        while ((i = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const data = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (data) events.push(JSON.parse(data.slice(6)));
        }
      }
    } catch { /* aborted */ }
  })();
  const waitFor = async (pred: (e: (typeof events)[number]) => boolean, ms = 3000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const hit = events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail(`no matching event within ${ms} ms; got ${JSON.stringify(events.map((e) => e.type))}`);
  };
  return { events, waitFor, close: async () => { ctrl.abort(); await pump; } };
}

beforeEach(async () => {
  db = await openTestDb();
  // The event stream needs a real server, so these tests run on the real clock.
  const now = Date.now();
  await seed(db, now);
  await seedDemoUsers(db, PASSWORD, now);
  app = buildApp(db, { now: () => Date.now(), sweepMs: 0, holdMinutes: 120, auth: { secret: "flow-test-secret-long-enough-123", ttlMinutes: 60 }, rateLimit: false });
});
afterEach(async () => {
  await app.close();
  await db.close();
});

describe("critical flows", () => {
  test("retailer restocks → shopper sees it → reserves → cancels → stock restored", async () => {
    // Greek yogurt (p08) starts out of stock at every store.
    assert.deepEqual(Object.values(await shelf("p08")), [0, 0, 0, 0, 0]);
    const outSearch = (await app.inject({ url: "/api/products/search?q=greek&inStock=true", headers: shopper })).json().data;
    assert.equal(outSearch.length, 0, "not offered while out of stock");

    // A shopper can't restock, and a retailer only for their own store.
    const id = await invId("s1", "p08");
    assert.equal((await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: shopper, payload: { delta: 6, reason: "restock" } })).statusCode, 401);
    const s2 = await login(demoRetailerEmail("s2"));
    assert.equal((await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: s2, payload: { delta: 6, reason: "restock" } })).statusCode, 403);
    assert.equal(await qtyOf("s1", "p08"), 0);

    const s1 = await login(demoRetailerEmail("s1"));
    const restock = await app.inject({ method: "PATCH", url: `/api/inventory/${id}`, headers: s1, payload: { delta: 6, reason: "restock" } });
    assert.equal(restock.statusCode, 200, restock.body);
    assert.equal(restock.json().data.inventory.qty, 6);
    assert.equal(restock.json().data.movement.type, "restock");

    // The shopper's app now shows it, and search offers it.
    assert.equal((await shelf("p08")).s1, 6);
    const inSearch = (await app.inject({ url: "/api/products/search?q=greek&inStock=true", headers: shopper })).json().data;
    assert.deepEqual(inSearch.map((r: { product: { id: string } }) => r.product.id), ["p08"]);

    // Reserve 2: they come off the shelf straight away.
    const res = await app.inject({ method: "POST", url: "/api/reservations", headers: { ...shopper, "idempotency-key": "flow-reserve-0001" }, payload: { storeId: "s1", productId: "p08", qty: 2, customer: "Riya Sharma" } });
    assert.equal(res.statusCode, 201, res.body);
    const order = res.json().data;
    assert.equal(order.mine, true);
    assert.equal(order.customer, "Riya Sharma");
    assert.equal((await shelf("p08")).s1, 4);

    // Another shopper sees the reservation without personal details; the store's retailer sees them.
    const publicView = (await app.inject({ url: `/api/reservations/${order.id}`, headers: otherShopper })).json().data;
    assert.notEqual(publicView.customer, "Riya Sharma");
    assert.equal(publicView.redacted, true);
    const retailerView = (await app.inject({ url: `/api/reservations/${order.id}`, headers: s1 })).json().data;
    assert.equal(retailerView.customer, "Riya Sharma");

    // Another shopper can't cancel it; the owner can, and the stock comes back exactly once.
    assert.equal((await app.inject({ method: "DELETE", url: `/api/reservations/${order.id}`, headers: otherShopper })).statusCode, 401);
    const cancel = await app.inject({ method: "DELETE", url: `/api/reservations/${order.id}`, headers: shopper });
    assert.equal(cancel.statusCode, 200);
    assert.equal(cancel.json().data.status, "Cancelled");
    assert.equal((await shelf("p08")).s1, 6);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/reservations/${order.id}`, headers: shopper })).statusCode, 409);
    assert.equal(await qtyOf("s1", "p08"), 6);

    // The movement log tells the same story.
    const since = restock.json().data.movement.at as string;
    const moves = (await app.inject({ url: "/api/movements?storeId=s1&days=1&limit=500", headers: s1 })).json().data as { productId: string; type: string; delta: number; at: string }[];
    const p08 = moves.filter((m) => m.productId === "p08" && m.at >= since).map((m) => `${m.type}:${m.delta}`).reverse();
    assert.deepEqual(p08, ["restock:6", "reservation:-2", "release:2"]);
  });

  test("a back-in-stock alert fires on restock, live on the event stream and in the alert list", async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    const sub = await app.inject({ method: "POST", url: "/api/notifications", headers: shopper, payload: { productId: "p08" } });
    assert.equal(sub.statusCode, 201);
    assert.equal(sub.json().data.notifiedAt, undefined, "still waiting: out of stock");

    const mine = await openStream(base, shopper["x-client-id"]);
    const other = await openStream(base, otherShopper["x-client-id"]);
    try {
      const admin = await login(DEMO_ADMIN_EMAIL);
      const restock = await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s3", "p08")}`, headers: admin, payload: { delta: 4, reason: "restock" } });
      assert.equal(restock.statusCode, 200);

      // Everyone sees the stock change; only the subscriber gets the alert.
      const inv = await mine.waitFor((e) => e.type === "inventory");
      assert.equal((inv.inventory as { qty: number; storeId: string }).qty, 4);
      const alert = await mine.waitFor((e) => e.type === "notification");
      const n = alert.notification as { productId: string; notifiedAt?: string; notifiedStoreId?: string };
      assert.equal(n.productId, "p08");
      assert.equal(n.notifiedStoreId, "s3");
      assert.ok(n.notifiedAt);
      await other.waitFor((e) => e.type === "inventory");
      assert.equal(other.events.some((e) => e.type === "notification"), false, "alerts go only to the subscriber");

      // After a reload the alert list shows it as notified, once.
      const list = (await app.inject({ url: "/api/notifications", headers: shopper })).json().data as { productId: string; notifiedAt?: string; notifiedStoreId?: string }[];
      assert.equal(list.length, 1);
      assert.equal(list[0].notifiedStoreId, "s3");

      // A second restock doesn't fire it again.
      const before = mine.events.filter((e) => e.type === "notification").length;
      await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s1", "p08")}`, headers: admin, payload: { delta: 2, reason: "restock" } });
      await mine.waitFor((e) => e.type === "inventory" && (e.inventory as { storeId: string }).storeId === "s1");
      assert.equal(mine.events.filter((e) => e.type === "notification").length, before);
    } finally {
      await mine.close();
      await other.close();
    }
  });

  test("a retailer runs a pickup from reserved to collected; stock stays sold", async () => {
    const s4 = await login(demoRetailerEmail("s4"));
    await app.inject({ method: "PATCH", url: `/api/inventory/${await invId("s4", "p07")}`, headers: s4, payload: { qty: 10 } });
    const order = (await app.inject({ method: "POST", url: "/api/reservations", headers: { ...shopper, "idempotency-key": "flow-pickup-0001" }, payload: { storeId: "s4", productId: "p07", qty: 3, customer: "Kabir" } })).json().data;
    assert.equal(await qtyOf("s4", "p07"), 7);

    const s5 = await login(demoRetailerEmail("s5"));
    assert.equal((await app.inject({ method: "PATCH", url: `/api/reservations/${order.id}`, headers: s5, payload: { status: "Ready" } })).statusCode, 403);
    assert.equal((await app.inject({ method: "PATCH", url: `/api/reservations/${order.id}`, headers: s4, payload: { status: "Ready" } })).json().data.status, "Ready");
    assert.equal((await app.inject({ method: "PATCH", url: `/api/reservations/${order.id}`, headers: s4, payload: { status: "Completed" } })).json().data.status, "Completed");

    // The shopper sees it collected, and cancelling now changes nothing.
    const mine = (await app.inject({ url: "/api/reservations?mine=true", headers: shopper })).json().data as { id: string; status: string }[];
    assert.deepEqual(mine.map((o) => [o.id, o.status]), [[order.id, "Completed"]]);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/reservations/${order.id}`, headers: shopper })).statusCode, 409);
    assert.equal(await qtyOf("s4", "p07"), 7);
  });
});
