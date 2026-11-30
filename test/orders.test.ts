import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openDb, type DB } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { buildApp } from "../src/app.ts";

let db: DB;
let app: ReturnType<typeof buildApp>;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db);
  app = buildApp(db);
});

const setQty = (storeId: number, productId: number, qty: number) =>
  db.prepare("UPDATE inventory SET qty = ? WHERE store_id = ? AND product_id = ?").run(qty, storeId, productId);

const order = (key: string, storeId: number, productId: number, qty = 1) =>
  app.inject({
    method: "POST",
    url: "/orders",
    headers: { "idempotency-key": key },
    payload: { storeId, items: [{ productId, qty }] },
  });

test("500 buyers racing for the last 50 units: exactly 50 win, stock ends at 0", async () => {
  setQty(1, 2, 50);
  const results = await Promise.all(Array.from({ length: 500 }, (_, i) => order(`race-buyer-${i}`, 1, 2)));

  const won = results.filter((r) => r.statusCode === 201).length;
  const lost = results.filter((r) => r.statusCode === 409).length;
  const left = (db.prepare("SELECT qty FROM inventory WHERE store_id = 1 AND product_id = 2").get() as { qty: number }).qty;
  const sold = (db.prepare("SELECT COALESCE(SUM(qty),0) AS s FROM order_items WHERE product_id = 2").get() as { s: number }).s;

  assert.equal(won, 50);
  assert.equal(lost, 450);
  assert.equal(left, 0);
  assert.equal(sold, 50, "units sold must equal starting stock");
});

test("a multi-item order is all-or-nothing", async () => {
  setQty(1, 1, 10);
  setQty(1, 3, 1);
  const res = await app.inject({
    method: "POST",
    url: "/orders",
    headers: { "idempotency-key": "multi-item-1" },
    payload: { storeId: 1, items: [{ productId: 1, qty: 2 }, { productId: 3, qty: 5 }] },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().productId, 3);
  const bananas = db.prepare("SELECT qty FROM inventory WHERE store_id = 1 AND product_id = 1").get() as { qty: number };
  assert.equal(bananas.qty, 10, "the first item must be rolled back");
});

test("retrying with the same Idempotency-Key does not create a second order", async () => {
  setQty(2, 5, 10);
  const first = await order("retry-key-123", 2, 5, 3);
  const second = await order("retry-key-123", 2, 5, 3);
  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 201);
  assert.equal(second.json().orderId, first.json().orderId);
  assert.equal(second.json().replayed, true);
  const left = db.prepare("SELECT qty FROM inventory WHERE store_id = 2 AND product_id = 5").get() as { qty: number };
  assert.equal(left.qty, 7);
});

test("reusing a key for a different order is rejected", async () => {
  await order("reused-key-1", 1, 1, 1);
  const res = await order("reused-key-1", 1, 1, 2);
  assert.equal(res.statusCode, 422);
});

test("orders without an Idempotency-Key are rejected", async () => {
  const res = await app.inject({ method: "POST", url: "/orders", payload: { storeId: 1, items: [{ productId: 1, qty: 1 }] } });
  assert.equal(res.statusCode, 400);
});

test("nearby returns only in-stock stores, closest first", async () => {
  setQty(1, 9, 0); // Koramangala out of eggs
  const res = await app.inject({ method: "GET", url: "/products/9/nearby?lat=12.9352&lng=77.6245&limit=8" });
  assert.equal(res.statusCode, 200);
  const rows = res.json() as { storeId: number; qty: number; distanceKm: number }[];
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.qty > 0));
  assert.ok(!rows.some((r) => r.storeId === 1));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].distanceKm >= rows[i - 1].distanceKm);
});

test("dashboard, inventory and stats endpoints respond", async () => {
  const page = await app.inject({ method: "GET", url: "/" });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers["content-type"] as string, /text\/html/);

  const inv = await app.inject({ method: "GET", url: "/inventory" });
  assert.equal(inv.json().length, 8 * 15);

  await order("stats-order-1", 1, 1, 1);
  const stats = (await app.inject({ method: "GET", url: "/stats" })).json();
  assert.equal(stats.orders, 1);
  assert.equal(stats.oversoldItems, 0);
});

test("demo set-stock sets an exact quantity", async () => {
  const res = await app.inject({ method: "POST", url: "/demo/set-stock", payload: { storeId: 4, productId: 7, qty: 50 } });
  assert.equal(res.statusCode, 200);
  const a = await app.inject({ method: "GET", url: "/stores/4/products/7/availability" });
  assert.equal(a.json().qty, 50);
});

test("availability reflects a sale", async () => {
  setQty(3, 6, 4);
  await order("availability-1", 3, 6, 4);
  const res = await app.inject({ method: "GET", url: "/stores/3/products/6/availability" });
  assert.deepEqual({ qty: res.json().qty, inStock: res.json().inStock }, { qty: 0, inStock: false });
});
