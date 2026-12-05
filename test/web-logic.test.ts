// Business-logic tests for the frontend demo (web/src/state/logic.ts). Pure functions, no browser.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { freshData, parseSaved, reducer, reserve, restockSuggestions, freshness, msLeft, stockHistory, topProducts, type DemoData } from "../web/src/state/logic.ts";
import { invKey, HOLD_MINUTES } from "../web/src/data/seed.ts";
import { manageableStores, parseSession } from "../web/src/lib/session.ts";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const at = (ms = NOW) => new Date(ms).toISOString();

function withStock(d: DemoData, storeId: string, productId: string, qty: number): DemoData {
  return { ...d, inventory: { ...d.inventory, [invKey(storeId, productId)]: qty } };
}

const input = (qty = 1, customer = "Riya") => ({ storeId: "s1", productId: "p01", qty, customer, slot: "Today, 6 pm – 7 pm" });

test("two reservations for the last unit: the first wins, the second is refused", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 1);
  const first = reserve(d, input(), NOW);
  d = first.data;
  const second = reserve(d, input(1, "Arjun"), NOW);
  assert.equal(first.result.ok, true);
  assert.equal(second.result.ok, false);
  assert.equal(second.result.ok === false && second.result.reason, "out_of_stock");
  assert.equal(second.data.inventory[invKey("s1", "p01")], 0);
  assert.equal(second.data.orders.filter((o) => o.mine).length, 1);
});

test("many reservations never sell more than the stock", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 7);
  let ok = 0;
  for (let i = 0; i < 20; i++) {
    const r = reserve(d, input(2, `Buyer ${i}`), NOW + i);
    d = r.data;
    if (r.result.ok) ok++;
  }
  assert.equal(ok, 3, "3 × 2 units fit into 7; the 4th needs 2 but only 1 is left");
  assert.equal(d.inventory[invKey("s1", "p01")], 1);
});

test("invalid reservations are rejected without changing state", () => {
  const d = withStock(freshData(NOW), "s1", "p01", 10);
  for (const bad of [{ ...input(0) }, { ...input(6) }, { ...input(1.5) }, { ...input(), storeId: "nope" }, { ...input(), productId: "nope" }]) {
    const r = reserve(d, bad, NOW);
    assert.equal(r.result.ok, false);
    assert.equal(r.data, d);
  }
});

test("cancelling a pickup returns the units; cancelling twice does nothing more", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 5);
  const r = reserve(d, input(3), NOW);
  assert.ok(r.result.ok);
  d = r.data;
  const id = r.result.ok ? r.result.order.id : "";
  d = reducer(d, { type: "order-status", orderId: id, status: "Cancelled", at: at() });
  assert.equal(d.inventory[invKey("s1", "p01")], 5);
  d = reducer(d, { type: "order-status", orderId: id, status: "Cancelled", at: at() });
  assert.equal(d.inventory[invKey("s1", "p01")], 5);
});

test("holds expire after the hold time and release their stock", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 4);
  const r = reserve(d, input(2), NOW);
  d = r.data;
  assert.ok(r.result.ok && msLeft(r.result.order, NOW) === HOLD_MINUTES * 60_000);
  const before = reducer(d, { type: "expire", at: at(NOW + (HOLD_MINUTES - 1) * 60_000) });
  assert.equal(before.inventory[invKey("s1", "p01")], 2, "still held one minute before expiry");
  const after = reducer(d, { type: "expire", at: at(NOW + HOLD_MINUTES * 60_000 + 1) });
  assert.equal(after.inventory[invKey("s1", "p01")], 4);
  const order = after.orders.find((o) => r.result.ok && o.id === r.result.order.id);
  assert.equal(order?.status, "Expired");
});

test("a completed pickup cannot be cancelled back onto the shelf", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 3);
  const r = reserve(d, input(1), NOW);
  d = r.data;
  const id = r.result.ok ? r.result.order.id : "";
  d = reducer(d, { type: "order-status", orderId: id, status: "Completed", at: at() });
  d = reducer(d, { type: "order-status", orderId: id, status: "Cancelled", at: at() });
  assert.equal(d.inventory[invKey("s1", "p01")], 2);
});

test("a back-in-stock alert fires when any store gets stock again", () => {
  let d = freshData(NOW);
  for (const s of ["s1", "s2", "s3", "s4", "s5"]) d = withStock(d, s, "p08", 0);
  d = reducer(d, { type: "toggle-alert", productId: "p08", at: at() });
  assert.equal(d.alerts[0].notifiedAt, undefined);
  d = reducer(d, { type: "set-stock", storeId: "s3", productId: "p08", qty: 12, kind: "restock", at: at() });
  assert.equal(d.alerts[0].notifiedStoreId, "s3");
});

test("stock never goes negative from a manual count", () => {
  const d = reducer(freshData(NOW), { type: "set-stock", storeId: "s1", productId: "p01", qty: -5, kind: "adjustment", at: at() });
  assert.equal(d.inventory[invKey("s1", "p01")], 0);
});

test("restock suggestions cover out-of-stock items and size the order from sales", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 0);
  // 28 units sold in the last week = 4 per day
  d = { ...d, movements: [{ id: "x", at: at(NOW - 86_400_000), storeId: "s1", productId: "p01", type: "sale", delta: -28, qtyAfter: 0 }, ...d.movements.filter((m) => !(m.storeId === "s1" && m.productId === "p01"))] };
  const s = restockSuggestions(d, ["s1"], NOW).find((x) => x.product.id === "p01");
  assert.ok(s);
  assert.equal(s.reason, "Out of stock");
  assert.equal(s.perDay, 4);
  assert.equal(s.suggested, 28, "7 days × 4 per day");
});

test("well-stocked slow sellers get no restock suggestion", () => {
  let d = withStock(freshData(NOW), "s1", "p01", 500);
  d = { ...d, movements: d.movements.filter((m) => !(m.storeId === "s1" && m.productId === "p01")) };
  assert.equal(restockSuggestions(d, ["s1"], NOW).some((x) => x.product.id === "p01"), false);
});

test("freshness buckets", () => {
  assert.equal(freshness(at(NOW - 5 * 60_000), NOW), "fresh");
  assert.equal(freshness(at(NOW - 90 * 60_000), NOW), "recent");
  assert.equal(freshness(at(NOW - 5 * 3_600_000), NOW), "stale");
  assert.equal(freshness(undefined, NOW), "stale");
});

test("stock history ends at today's real stock level", () => {
  const d = freshData(NOW);
  const h = stockHistory(d, "p01", ["s1", "s2"], NOW);
  assert.equal(h.points.length, 7);
  assert.equal(h.points.at(-1)?.level, d.inventory[invKey("s1", "p01")] + d.inventory[invKey("s2", "p01")]);
});

test("top products are sorted by units sold", () => {
  const top = topProducts(freshData(NOW), ["s1", "s2", "s3", "s4", "s5"], NOW);
  assert.ok(top.length > 0);
  for (let i = 1; i < top.length; i++) assert.ok(top[i - 1].units >= top[i].units);
});

test("saved data from an older version or corrupt JSON starts fresh", () => {
  assert.equal(parseSaved('{"version":1,"inventory":{}}', NOW).version, 2);
  assert.equal(parseSaved("{not json", NOW).version, 2);
  assert.equal(parseSaved(null, NOW).orders.length > 0, true);
});

// ---------- stockout impact simulator ----------
import { simulate, impact } from "../web/src/lib/simulator.ts";

const AREAS = ["A", "B", "C", "D", "E"];

test("simulator: live counts never cause wasted trips and never serve fewer shoppers", () => {
  for (const stock of [0, 3, 8, 20]) {
    for (const customers of [10, 40]) {
      const p = { stores: 3, stock, customers, demand: 1, price: 100 };
      const r = simulate(p, AREAS);
      const w = impact(r.without[customers], customers, p);
      const s = impact(r.with[customers], customers, p);
      assert.equal(s.wastedVisits, 0);
      assert.ok(s.served >= w.served, `stock ${stock}, customers ${customers}`);
    }
  }
});

test("simulator: nobody is served more than the stock allows", () => {
  const p = { stores: 2, stock: 5, customers: 50, demand: 2, price: 10 };
  const r = simulate(p, AREAS);
  for (const mode of ["with", "without"] as const) {
    const last = r[mode].at(-1)!;
    assert.ok(last.served * p.demand <= p.stores * p.stock);
    assert.ok(last.stocks.every((x) => x >= 0));
  }
  // With live counts each store serves every shopper it can: 5 units / 2 each = 2 per store, 1 unit left over.
  assert.equal(r.with.at(-1)!.served, 4);
  assert.deepEqual(r.with.at(-1)!.stocks, [1, 1]);
});

test("simulator: lost revenue = missed shoppers × units × price", () => {
  const p = { stores: 1, stock: 4, customers: 10, demand: 2, price: 299 };
  const r = simulate(p, AREAS);
  const s = impact(r.with[10], 10, p);
  assert.equal(s.served, 2);
  assert.equal(s.missed, 8);
  assert.equal(s.lostUnits, 16);
  assert.equal(s.lostRevenue, 16 * 299);
  assert.equal(s.fulfilment, 0.2);
});

test("simulator: same inputs give the same result", () => {
  const p = { stores: 4, stock: 9, customers: 60, demand: 1, price: 50 };
  assert.deepEqual(simulate(p, AREAS), simulate(p, AREAS));
});

// ---------- API snapshot (first load and resync after a dropped live connection) ----------
import { fromApiSnapshot, mergeOrder } from "../web/src/lib/snapshot.ts";

test("snapshot: server values replace stale browser data, ids and locality are kept", () => {
  const order = { id: "ORD-1", pickupCode: "SP-1000", storeId: "s1", customer: "Riya", items: [{ productId: "p01", qty: 1, price: 48 }], status: "Reserved" as const, channel: "Pickup" as const, mine: true, createdAt: "2026-12-03T10:00:00Z", expiresAt: "2026-12-03T12:00:00Z" };
  const { data, inventoryIds } = fromApiSnapshot(
    {
      inventory: [
        { id: 7, storeId: "s1", productId: "p01", qty: 0, version: 3, updatedAt: "2026-12-03T10:05:00Z" },
        { id: 8, storeId: "s2", productId: "p01", qty: 12, version: 1, updatedAt: "2026-12-03T09:00:00Z" },
      ],
      orders: [order],
      movements: [{ id: "99", at: "2026-12-03T10:05:00Z", storeId: "s1", productId: "p01", type: "sale", delta: -3, qtyAfter: 0 }],
      alerts: [{ id: 4, productId: "p08", createdAt: "2026-12-03T09:30:00Z", notifiedAt: "2026-12-03T10:01:00Z", notifiedStoreId: "s2" }],
    },
    "dlf3",
  );
  assert.equal(data.inventory["s1:p01"], 0);
  assert.equal(data.inventory["s2:p01"], 12);
  assert.equal(data.updatedAt["s1:p01"], "2026-12-03T10:05:00Z");
  assert.equal(inventoryIds.get("s2:p01"), 8);
  assert.equal(data.localityId, "dlf3");
  assert.deepEqual(data.orders, [order]);
  assert.equal(data.movements.length, 1);
  assert.deepEqual(data.alerts[0], { id: 4, productId: "p08", createdAt: "2026-12-03T09:30:00Z", notifiedAt: "2026-12-03T10:01:00Z", notifiedStoreId: "s2" });
});

test("snapshot: an empty server snapshot gives empty data, not stale leftovers", () => {
  const { data, inventoryIds } = fromApiSnapshot({ inventory: [], orders: [], movements: [], alerts: [] }, "sec44");
  assert.deepEqual(data.inventory, {});
  assert.equal(inventoryIds.size, 0);
  assert.equal(data.orders.length, 0);
});

describe("retailer session", () => {
  const user = { id: 2, email: "retailer.s1@stockpulse.demo", role: "retailer" as const, storeId: "s1" };
  const now = Date.parse("2026-12-04T10:00:00Z");

  test("a stored session is used only while it is valid and unexpired", () => {
    const good = JSON.stringify({ token: "t.s", expiresAt: "2026-12-04T11:00:00Z", user });
    assert.equal(parseSession(good, now)?.user.storeId, "s1");
    assert.equal(parseSession(JSON.stringify({ token: "t.s", expiresAt: "2026-12-04T09:59:00Z", user }), now), null, "expired");
    assert.equal(parseSession(JSON.stringify({ token: "t.s", expiresAt: "2026-12-04T11:00:00Z", user: { ...user, role: "owner" } }), now), null);
    assert.equal(parseSession("{not json", now), null);
    assert.equal(parseSession(null, now), null);
  });

  test("retailers manage their own store; admins manage every store", () => {
    const ids = ["s1", "s2", "s3"];
    assert.deepEqual(manageableStores(user, ids), ["s1"]);
    assert.deepEqual(manageableStores({ ...user, role: "admin", storeId: null }, ids), ids);
  });
});

test("reservation updates: the public view never replaces details this browser already has", () => {
  const full = { id: "ORD-1", pickupCode: "SP-1234", storeId: "s1", customer: "Riya", items: [], status: "Reserved" as const, channel: "Pickup" as const, mine: true, createdAt: "2026-12-05T10:00:00Z", redacted: false };
  const pub = { ...full, customer: "R***", pickupCode: "SP-****", mine: false, redacted: true, status: "Ready" as const };
  const merged = mergeOrder(full, pub);
  assert.equal(merged.customer, "Riya");
  assert.equal(merged.pickupCode, "SP-1234");
  assert.equal(merged.status, "Ready", "the new status still applies");
  assert.equal(merged.mine, true);
  assert.equal(mergeOrder(undefined, pub).customer, "R***", "a new order shows the public view");
  assert.equal(mergeOrder(pub, full).customer, "Riya", "full details replace a public view");
});
