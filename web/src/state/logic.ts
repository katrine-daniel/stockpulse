/**
 * All demo business logic, with no React: state shape, the reducer, reservation safety,
 * expiry, freshness, sales velocity and restock recommendations. The UI and the tests in
 * test/web-logic.test.ts use the same functions.
 */
import { PRODUCTS, productById } from "../data/products.ts";
import { LOCALITIES, STORES } from "../data/stores.ts";
import { HOLD_MINUTES, invKey, pickupCode, rng, seedInventory, seedMovements, seedOrders } from "../data/seed.ts";
import type { Inventory, Movement, MovementType, Order, OrderStatus, Product, StockAlert } from "../data/types.ts";

export interface DemoData {
  version: 2;
  inventory: Inventory;
  /** When each store × product count last changed (freshness shown to shoppers). */
  updatedAt: Record<string, string>;
  orders: Order[];
  movements: Movement[];
  alerts: StockAlert[];
  localityId: string;
}

const MAX_MOVEMENTS = 600;

export function freshData(now = Date.now()): DemoData {
  const inventory = seedInventory();
  const rand = rng(9);
  const updatedAt: Record<string, string> = {};
  for (const k of Object.keys(inventory)) updatedAt[k] = new Date(now - Math.floor(2 + rand() * 170) * 60_000).toISOString();
  return {
    version: 2,
    inventory,
    updatedAt,
    orders: seedOrders(now),
    movements: seedMovements(now, inventory),
    alerts: [],
    localityId: LOCALITIES[0].id,
  };
}

/** Parses saved demo data; anything unreadable or from an older version starts fresh. */
export function parseSaved(raw: string | null, now = Date.now()): DemoData {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<DemoData>;
      if (parsed.version === 2 && parsed.inventory && parsed.orders && parsed.movements) return parsed as DemoData;
    } catch {
      /* corrupt data: start fresh */
    }
  }
  return freshData(now);
}

export type Action =
  | { type: "set-stock"; storeId: string; productId: string; qty: number; kind: MovementType; note?: string; at: string }
  | { type: "reserve"; order: Order; at: string }
  | { type: "order-status"; orderId: string; status: OrderStatus; at: string }
  | { type: "expire"; at: string }
  | { type: "toggle-alert"; productId: string; at: string }
  | { type: "locality"; id: string }
  | { type: "reset"; data: DemoData };

let mvCounter = 0;
const mvId = () => `mv-${Date.now().toString(36)}-${mvCounter++}`;

const isOpen = (o: Order) => o.status === "Reserved" || o.status === "Ready";

/** Marks waiting back-in-stock alerts as notified when their product is available again. */
function checkAlerts(d: DemoData, productId: string, storeId: string, at: string): StockAlert[] {
  return d.alerts.map((a) =>
    a.productId === productId && !a.notifiedAt && (d.inventory[invKey(storeId, productId)] ?? 0) > 0
      ? { ...a, notifiedAt: at, notifiedStoreId: storeId }
      : a,
  );
}

/** Puts an order's units back on the shelf (cancelled or expired hold). */
function releaseOrder(d: DemoData, order: Order, at: string, why: string): DemoData {
  const inventory = { ...d.inventory };
  const updatedAt = { ...d.updatedAt };
  const movements: Movement[] = [];
  for (const line of order.items) {
    const k = invKey(order.storeId, line.productId);
    inventory[k] = (inventory[k] ?? 0) + line.qty;
    updatedAt[k] = at;
    movements.push({ id: mvId(), at, storeId: order.storeId, productId: line.productId, type: "release", delta: line.qty, qtyAfter: inventory[k], note: `${order.id} ${why}` });
  }
  let next: DemoData = { ...d, inventory, updatedAt, movements: [...movements, ...d.movements].slice(0, MAX_MOVEMENTS) };
  for (const line of order.items) next = { ...next, alerts: checkAlerts(next, line.productId, order.storeId, at) };
  return next;
}

export function reducer(d: DemoData, a: Action): DemoData {
  switch (a.type) {
    case "set-stock": {
      const k = invKey(a.storeId, a.productId);
      const qty = Math.max(0, Math.min(9999, Math.round(a.qty)));
      const delta = qty - (d.inventory[k] ?? 0);
      if (!Number.isFinite(qty) || delta === 0) return d;
      const next: DemoData = {
        ...d,
        inventory: { ...d.inventory, [k]: qty },
        updatedAt: { ...d.updatedAt, [k]: a.at },
        movements: [
          { id: mvId(), at: a.at, storeId: a.storeId, productId: a.productId, type: a.kind, delta, qtyAfter: qty, note: a.note },
          ...d.movements,
        ].slice(0, MAX_MOVEMENTS),
      };
      return { ...next, alerts: checkAlerts(next, a.productId, a.storeId, a.at) };
    }
    case "reserve": {
      // All-or-nothing, and never below zero: the same rule as the API's conditional UPDATE.
      const inventory = { ...d.inventory };
      const updatedAt = { ...d.updatedAt };
      const movements: Movement[] = [];
      for (const line of a.order.items) {
        const k = invKey(a.order.storeId, line.productId);
        if (line.qty < 1 || (inventory[k] ?? 0) < line.qty) return d;
        inventory[k] -= line.qty;
        updatedAt[k] = a.at;
        movements.push({ id: mvId(), at: a.at, storeId: a.order.storeId, productId: line.productId, type: "reservation", delta: -line.qty, qtyAfter: inventory[k], note: `${a.order.id} · ${a.order.customer}` });
      }
      return { ...d, inventory, updatedAt, orders: [a.order, ...d.orders], movements: [...movements, ...d.movements].slice(0, MAX_MOVEMENTS) };
    }
    case "order-status": {
      const order = d.orders.find((o) => o.id === a.orderId);
      if (!order || order.status === a.status || !isOpen(order)) return d;
      const next: DemoData = { ...d, orders: d.orders.map((o) => (o.id === a.orderId ? { ...o, status: a.status } : o)) };
      if (a.status === "Cancelled" || a.status === "Expired") return releaseOrder(next, order, a.at, a.status === "Cancelled" ? "cancelled" : "expired");
      return next;
    }
    case "expire": {
      const now = Date.parse(a.at);
      const due = d.orders.filter((o) => isOpen(o) && o.expiresAt && Date.parse(o.expiresAt) <= now);
      if (!due.length) return d;
      let next: DemoData = { ...d, orders: d.orders.map((o) => (due.includes(o) ? { ...o, status: "Expired" as const } : o)) };
      for (const o of due) next = releaseOrder(next, o, a.at, "expired");
      return next;
    }
    case "toggle-alert": {
      const exists = d.alerts.some((x) => x.productId === a.productId);
      return { ...d, alerts: exists ? d.alerts.filter((x) => x.productId !== a.productId) : [{ productId: a.productId, createdAt: a.at }, ...d.alerts] };
    }
    case "locality":
      return LOCALITIES.some((l) => l.id === a.id) ? { ...d, localityId: a.id } : d;
    case "reset":
      return a.data;
  }
}

export type ReserveInput = { storeId: string; productId: string; qty: number; customer: string; slot: string };
export type ReserveResult = { ok: true; order: Order } | { ok: false; available: number; reason: "out_of_stock" | "invalid" };

/**
 * Validates and applies a reservation against the latest state. Returns the new state, so two
 * reservations in the same moment are applied one after the other and the second sees the first.
 */
export function reserve(d: DemoData, input: ReserveInput, now = Date.now(), rand: () => number = Math.random): { data: DemoData; result: ReserveResult } {
  const available = d.inventory[invKey(input.storeId, input.productId)] ?? 0;
  const product = productById(input.productId);
  if (!product || !STORES.some((s) => s.id === input.storeId) || !Number.isInteger(input.qty) || input.qty < 1 || input.qty > 5) {
    return { data: d, result: { ok: false, available, reason: "invalid" } };
  }
  if (available < input.qty) return { data: d, result: { ok: false, available, reason: "out_of_stock" } };
  const at = new Date(now).toISOString();
  const order: Order = {
    id: `ORD-${now.toString().slice(-6)}${Math.floor(rand() * 10)}`,
    pickupCode: pickupCode(rand),
    storeId: input.storeId,
    customer: input.customer.trim().slice(0, 40) || "Guest",
    items: [{ productId: input.productId, qty: input.qty, price: product.price }],
    status: "Reserved",
    channel: "Pickup",
    mine: true,
    pickupSlot: input.slot,
    createdAt: at,
    expiresAt: new Date(now + HOLD_MINUTES * 60_000).toISOString(),
  };
  const data = reducer(d, { type: "reserve", order, at });
  if (data === d) return { data: d, result: { ok: false, available, reason: "out_of_stock" } };
  return { data, result: { ok: true, order } };
}

/* ---------- selectors ---------- */

export function stockStatus(qty: number, reorderLevel: number): "out" | "low" | "ok" {
  if (qty <= 0) return "out";
  if (qty <= reorderLevel) return "low";
  return "ok";
}

export type Freshness = "fresh" | "recent" | "stale";

/** How much to trust a count: under 30 minutes is fresh, under 3 hours recent, older is stale. */
export function freshness(updatedAt: string | undefined, now = Date.now()): Freshness {
  if (!updatedAt) return "stale";
  const min = (now - Date.parse(updatedAt)) / 60_000;
  return min < 30 ? "fresh" : min < 180 ? "recent" : "stale";
}

export function msLeft(order: Order, now = Date.now()) {
  return order.expiresAt ? Math.max(0, Date.parse(order.expiresAt) - now) : 0;
}

/** Units sold or reserved for one store × product per day, averaged over the last `days` days. */
export function dailySales(d: DemoData, storeId: string, productId: string, now = Date.now(), days = 7) {
  const since = now - days * 86_400_000;
  let units = 0;
  for (const m of d.movements) {
    if (m.storeId !== storeId || m.productId !== productId) continue;
    if ((m.type === "sale" || m.type === "reservation") && Date.parse(m.at) >= since) units += -m.delta;
  }
  return units / days;
}

export interface RestockSuggestion {
  storeId: string;
  product: Product;
  qty: number;
  perDay: number;
  /** Days the current stock lasts at the recent sales rate (Infinity when nothing sold). */
  daysLeft: number;
  suggested: number;
  reason: string;
}

/**
 * Suggests a restock when stock is at or below the reorder level, or will run out within
 * `coverDays` at the recent sales rate. The suggested amount covers `targetDays` of sales
 * and never drops below three times the reorder level.
 */
export function restockSuggestions(d: DemoData, storeIds: string[], now = Date.now(), coverDays = 3, targetDays = 7): RestockSuggestion[] {
  const out: RestockSuggestion[] = [];
  for (const storeId of storeIds) {
    for (const product of PRODUCTS) {
      const qty = d.inventory[invKey(storeId, product.id)] ?? 0;
      const perDay = dailySales(d, storeId, product.id, now);
      const daysLeft = perDay > 0 ? qty / perDay : Infinity;
      const low = qty <= product.reorderLevel;
      if (!low && daysLeft >= coverDays) continue;
      const target = Math.max(product.reorderLevel * 3, Math.ceil(perDay * targetDays));
      const suggested = Math.max(1, target - qty);
      const reason =
        qty === 0 ? "Out of stock" : daysLeft < coverDays ? `Runs out in ~${Math.max(1, Math.round(daysLeft))} ${Math.round(daysLeft) <= 1 ? "day" : "days"}` : `At or below reorder level (${product.reorderLevel})`;
      out.push({ storeId, product, qty, perDay, daysLeft, suggested, reason });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || a.qty - b.qty);
}

/** Stock level over time for one product (summed over the given stores), rebuilt from movements. */
export function stockHistory(d: DemoData, productId: string, storeIds: string[], now = Date.now(), days = 7) {
  const set = new Set(storeIds);
  let level = storeIds.reduce((n, s) => n + (d.inventory[invKey(s, productId)] ?? 0), 0);
  const moves = d.movements.filter((m) => m.productId === productId && set.has(m.storeId)).sort((a, b) => b.at.localeCompare(a.at));
  // Walk back from today: each day's closing level is the level before later movements were applied.
  const points: { day: number; level: number }[] = [];
  let i = 0;
  for (let k = 0; k < days; k++) {
    const dayEnd = now - k * 86_400_000;
    while (i < moves.length && Date.parse(moves[i].at) > dayEnd) level -= moves[i++].delta;
    points.push({ day: k, level: Math.max(0, level) });
  }
  return { points: points.reverse(), moves };
}

/** Units and revenue from sales and pickups per day, for the analytics chart. */
export function salesByDay(d: DemoData, storeIds: string[], now = Date.now(), days = 7) {
  const set = new Set(storeIds);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, k) => {
    const start = today.getTime() - (days - 1 - k) * 86_400_000;
    const end = start + 86_400_000;
    let sold = 0, restocked = 0, revenue = 0;
    for (const m of d.movements) {
      const t = Date.parse(m.at);
      if (t < start || t >= end || !set.has(m.storeId)) continue;
      if (m.type === "sale" || m.type === "reservation") {
        sold += -m.delta;
        revenue += -m.delta * (productById(m.productId)?.price ?? 0);
      }
      if (m.type === "restock") restocked += m.delta;
    }
    return { label: k === days - 1 ? "Today" : new Date(start).toLocaleDateString("en-IN", { weekday: "short" }), sold, restocked, revenue };
  });
}

/** Best sellers over the last week, used for "Popular near you" and the retailer's top products. */
export function topProducts(d: DemoData, storeIds: string[], now = Date.now(), limit = 6) {
  const set = new Set(storeIds);
  const since = now - 7 * 86_400_000;
  const units = new Map<string, number>();
  for (const m of d.movements) {
    if (!set.has(m.storeId) || Date.parse(m.at) < since || (m.type !== "sale" && m.type !== "reservation")) continue;
    units.set(m.productId, (units.get(m.productId) ?? 0) + -m.delta);
  }
  // Seed orders have no movements of their own; the shopper's reservations are already counted above.
  for (const o of d.orders) {
    if (o.mine || !set.has(o.storeId) || o.status === "Cancelled" || o.status === "Expired") continue;
    for (const l of o.items) units.set(l.productId, (units.get(l.productId) ?? 0) + l.qty);
  }
  return [...units.entries()]
    .map(([id, u]) => ({ product: productById(id)!, units: u }))
    .filter((x) => x.product)
    .sort((a, b) => b.units - a.units)
    .slice(0, limit);
}

/* ---------- analytics (shared by the API and the offline demo) ---------- */

export interface Analytics {
  storeIds: string[];
  kpis: { products: number; units: number; inventoryValue: number; lowStock: number; outOfStock: number; pendingReservations: number; readyReservations: number };
  health: { ok: number; low: number; out: number };
  salesByDay: ReturnType<typeof salesByDay>;
  weekRevenue: number;
  weekUnits: number;
  topProducts: { productId: string; units: number }[];
  restock: { storeId: string; productId: string; qty: number; perDay: number; daysLeft: number | null; suggested: number; reason: string }[];
  valueByCategory: { category: string; value: number }[];
}

export function computeAnalytics(d: DemoData, storeIds: string[], now = Date.now()): Analytics {
  let units = 0, value = 0, ok = 0, low = 0, out = 0;
  const byCat = new Map<string, number>();
  for (const s of storeIds) {
    for (const p of PRODUCTS) {
      const q = d.inventory[invKey(s, p.id)] ?? 0;
      units += q;
      value += q * p.price;
      byCat.set(p.category, (byCat.get(p.category) ?? 0) + q * p.price);
      const st = stockStatus(q, p.reorderLevel);
      if (st === "out") out++;
      else if (st === "low") low++;
      else ok++;
    }
  }
  const set = new Set(storeIds);
  const open = d.orders.filter((o) => set.has(o.storeId) && isOpen(o));
  const days = salesByDay(d, storeIds, now);
  return {
    storeIds,
    kpis: { products: PRODUCTS.length, units, inventoryValue: value, lowStock: low, outOfStock: out, pendingReservations: open.length, readyReservations: open.filter((o) => o.status === "Ready").length },
    health: { ok, low, out },
    salesByDay: days,
    weekRevenue: days.reduce((n, x) => n + x.revenue, 0),
    weekUnits: days.reduce((n, x) => n + x.sold, 0),
    topProducts: topProducts(d, storeIds, now, 6).map((t) => ({ productId: t.product.id, units: t.units })),
    restock: restockSuggestions(d, storeIds, now).map((r) => ({
      storeId: r.storeId, productId: r.product.id, qty: r.qty, perDay: Math.round(r.perDay * 100) / 100,
      daysLeft: Number.isFinite(r.daysLeft) ? Math.round(r.daysLeft * 10) / 10 : null, suggested: r.suggested, reason: r.reason,
    })),
    valueByCategory: [...byCat.entries()].map(([category, v]) => ({ category, value: v })).sort((a, b) => b.value - a.value),
  };
}

export interface Stockout {
  storeId: string;
  productId: string;
  /** When the count last reached zero, if a movement recorded it. */
  since: string | null;
  perDay: number;
  /** Units of demand missed so far, at the recent sales rate (an estimate). */
  estimatedLostUnits: number;
  estimatedLostRevenue: number;
}

/** Every store × product that is out of stock now, with an estimate of the sales it is missing. */
export function computeStockouts(d: DemoData, storeIds: string[], now = Date.now()): { stockouts: Stockout[]; totals: { slots: number; estimatedLostUnits: number; estimatedLostRevenue: number } } {
  const out: Stockout[] = [];
  for (const s of storeIds) {
    for (const p of PRODUCTS) {
      if ((d.inventory[invKey(s, p.id)] ?? 0) > 0) continue;
      const zero = d.movements.find((m) => m.storeId === s && m.productId === p.id && m.qtyAfter === 0);
      const since = zero?.at ?? d.updatedAt[invKey(s, p.id)] ?? null;
      const perDay = dailySales(d, s, p.id, now);
      const daysOut = since ? Math.max(0, (now - Date.parse(since)) / 86_400_000) : 0;
      const lost = Math.round(perDay * daysOut * 10) / 10;
      out.push({ storeId: s, productId: p.id, since, perDay: Math.round(perDay * 100) / 100, estimatedLostUnits: lost, estimatedLostRevenue: Math.round(lost * p.price) });
    }
  }
  out.sort((a, b) => b.estimatedLostRevenue - a.estimatedLostRevenue);
  return {
    stockouts: out,
    totals: { slots: out.length, estimatedLostUnits: Math.round(out.reduce((n, x) => n + x.estimatedLostUnits, 0) * 10) / 10, estimatedLostRevenue: out.reduce((n, x) => n + x.estimatedLostRevenue, 0) },
  };
}
