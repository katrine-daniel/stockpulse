import { PRODUCTS } from "./products.ts";
import { STORES } from "./stores.ts";
import type { Inventory, Movement, MovementType, Order, OrderStatus } from "./types.ts";

export const invKey = (storeId: string, productId: string) => `${storeId}:${productId}`;

/** Small deterministic random generator so every reset produces the same demo. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * Hand-picked stock situations that make the demo tell a story:
 * - Greek yogurt is out everywhere (alternatives + back-in-stock alert)
 * - Croissants are almost gone (only 2 left, at one store)
 * - Sunscreen is low across the network
 * - Spinach and almonds are missing at some stores
 */
const OVERRIDES: Record<string, Record<string, number>> = {
  p08: { s1: 0, s2: 0, s3: 0, s4: 0, s5: 0 },
  p13: { s1: 0, s2: 0, s3: 2, s4: 0, s5: 0 },
  p27: { s1: 3, s2: 0, s3: 1, s4: 0, s5: 4 },
  p05: { s1: 0, s2: 3, s4: 0 },
  p21: { s1: 0, s2: 0 },
  p22: { s4: 2 },
  p11: { s5: 0 },
  p29: { s3: 3 },
  p02: { s2: 5 },
};

export function seedInventory(): Inventory {
  const rand = rng(2026);
  const inv: Inventory = {};
  for (const store of STORES) {
    for (const p of PRODUCTS) {
      const r = rand();
      // ~10% out, ~15% low, the rest healthy.
      let qty: number;
      if (r < 0.1) qty = 0;
      else if (r < 0.25) qty = 1 + Math.floor(rand() * p.reorderLevel);
      else qty = p.reorderLevel + 4 + Math.floor(rand() * 40);
      inv[invKey(store.id, p.id)] = OVERRIDES[p.id]?.[store.id] ?? qty;
    }
  }
  return inv;
}

const CUSTOMERS = [
  "Aarav M.", "Ishita K.", "Rohan S.", "Meera P.", "Kabir J.", "Ananya R.", "Vikram T.",
  "Sana Q.", "Dev A.", "Priya N.", "Arjun B.", "Tara G.", "Neel C.", "Zoya H.",
];

export const pickupCode = (rand: () => number) => `SP-${1000 + Math.floor(rand() * 9000)}`;

export function seedOrders(now: number): Order[] {
  const rand = rng(77);
  const statuses: OrderStatus[] = [
    "Reserved", "Ready", "Reserved", "Completed", "Completed", "Ready", "Completed",
    "Cancelled", "Completed", "Completed", "Reserved", "Completed", "Completed", "Cancelled",
  ];
  return statuses.map((status, i) => {
    const store = STORES[i % STORES.length];
    const lines = 1 + Math.floor(rand() * 3);
    const used = new Set<string>();
    const items = Array.from({ length: lines }, () => {
      let p = PRODUCTS[Math.floor(rand() * PRODUCTS.length)];
      while (used.has(p.id) || p.id === "p08") p = PRODUCTS[Math.floor(rand() * PRODUCTS.length)];
      used.add(p.id);
      return { productId: p.id, qty: 1 + Math.floor(rand() * 3), price: p.price };
    });
    const open = status === "Reserved" || status === "Ready";
    // Open holds are recent so they haven't expired yet; finished orders are spread over the past week.
    const minutesAgo = open ? 8 + i * 9 : 90 + i * 140;
    const created = now - minutesAgo * 60_000;
    return {
      id: `ORD-${(24810 - i * 7).toString()}`,
      pickupCode: pickupCode(rand),
      storeId: store.id,
      customer: CUSTOMERS[i % CUSTOMERS.length],
      items,
      status,
      channel: i % 3 === 2 ? "In-store" : "Pickup",
      mine: false,
      createdAt: new Date(created).toISOString(),
      expiresAt: open ? new Date(created + HOLD_MINUTES * 60_000).toISOString() : undefined,
    } satisfies Order;
  });
}

/** How long a pickup reservation holds stock before it is released. */
export const HOLD_MINUTES = 120;

/** Seven days of sales and restocks so the movement chart has history from the first load. */
export function seedMovements(now: number, inv: Inventory): Movement[] {
  const rand = rng(404);
  const out: Movement[] = [];
  const day = 86_400_000;
  let n = 0;
  for (let d = 6; d >= 0; d--) {
    const events = 10 + Math.floor(rand() * 8);
    for (let e = 0; e < events; e++) {
      const store = STORES[Math.floor(rand() * STORES.length)];
      const p = PRODUCTS[Math.floor(rand() * PRODUCTS.length)];
      const type: MovementType = rand() < 0.72 ? "sale" : "restock";
      const delta = type === "sale" ? -(1 + Math.floor(rand() * 6)) : 12 + Math.floor(rand() * 24);
      const at = now - d * day - Math.floor(rand() * (d === 0 ? 6 : 14)) * 3_600_000;
      out.push({
        id: `mv-seed-${n++}`,
        at: new Date(at).toISOString(),
        storeId: store.id,
        productId: p.id,
        type,
        delta,
        qtyAfter: inv[invKey(store.id, p.id)],
        note: type === "restock" ? "Supplier delivery" : undefined,
      });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
