import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { PRODUCTS, productById } from "../data/products.ts";
import { LOCALITIES, STORES, storeById } from "../data/stores.ts";
import { invKey, pickupCode, rng, seedInventory, seedMovements, seedOrders } from "../data/seed.ts";
import type { Inventory, Locality, Movement, MovementType, Order, OrderStatus, StockAlert } from "../data/types.ts";
import { useToast } from "../components/Toast.tsx";

const STORAGE_KEY = "stockpulse-demo-v1";

export interface DemoData {
  version: 1;
  inventory: Inventory;
  /** When each store × product count last changed (freshness shown to shoppers). */
  updatedAt: Record<string, string>;
  orders: Order[];
  movements: Movement[];
  alerts: StockAlert[];
  localityId: string;
}

function freshData(): DemoData {
  const now = Date.now();
  const inventory = seedInventory();
  const rand = rng(9);
  const updatedAt: Record<string, string> = {};
  for (const k of Object.keys(inventory)) updatedAt[k] = new Date(now - Math.floor(2 + rand() * 170) * 60_000).toISOString();
  return {
    version: 1,
    inventory,
    updatedAt,
    orders: seedOrders(now),
    movements: seedMovements(now, inventory),
    alerts: [],
    localityId: LOCALITIES[0].id,
  };
}

function loadData(): DemoData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoData;
      if (parsed.version === 1 && parsed.inventory) return parsed;
    }
  } catch {
    /* private mode or corrupt data: start fresh */
  }
  return freshData();
}

type Action =
  | { type: "set-stock"; storeId: string; productId: string; qty: number; kind: MovementType; note?: string }
  | { type: "reserve"; order: Order }
  | { type: "order-status"; orderId: string; status: OrderStatus }
  | { type: "toggle-alert"; productId: string }
  | { type: "locality"; id: string }
  | { type: "reset"; data: DemoData };

let mvCounter = 0;
const mvId = () => `mv-${Date.now().toString(36)}-${mvCounter++}`;

/** Marks waiting back-in-stock alerts as notified when their product is available again. */
function checkAlerts(d: DemoData, productId: string, storeId: string, at: string): StockAlert[] {
  return d.alerts.map((a) =>
    a.productId === productId && !a.notifiedAt && d.inventory[invKey(storeId, productId)] > 0
      ? { ...a, notifiedAt: at, notifiedStoreId: storeId }
      : a,
  );
}

function reducer(d: DemoData, a: Action): DemoData {
  const at = new Date().toISOString();
  switch (a.type) {
    case "set-stock": {
      const k = invKey(a.storeId, a.productId);
      const qty = Math.max(0, Math.min(9999, Math.round(a.qty)));
      const delta = qty - (d.inventory[k] ?? 0);
      if (delta === 0) return d;
      const next: DemoData = {
        ...d,
        inventory: { ...d.inventory, [k]: qty },
        updatedAt: { ...d.updatedAt, [k]: at },
        movements: [
          { id: mvId(), at, storeId: a.storeId, productId: a.productId, type: a.kind, delta, qtyAfter: qty, note: a.note },
          ...d.movements,
        ].slice(0, 400),
      };
      return { ...next, alerts: checkAlerts(next, a.productId, a.storeId, at) };
    }
    case "reserve": {
      const inventory = { ...d.inventory };
      const updatedAt = { ...d.updatedAt };
      const movements: Movement[] = [];
      for (const line of a.order.items) {
        const k = invKey(a.order.storeId, line.productId);
        // The same guard as the API: never let stock go below zero.
        if ((inventory[k] ?? 0) < line.qty) return d;
        inventory[k] -= line.qty;
        updatedAt[k] = at;
        movements.push({
          id: mvId(), at, storeId: a.order.storeId, productId: line.productId, type: "reservation",
          delta: -line.qty, qtyAfter: inventory[k], note: `${a.order.id} · ${a.order.customer}`,
        });
      }
      return { ...d, inventory, updatedAt, orders: [a.order, ...d.orders], movements: [...movements, ...d.movements].slice(0, 400) };
    }
    case "order-status": {
      const order = d.orders.find((o) => o.id === a.orderId);
      if (!order || order.status === a.status) return d;
      let next: DemoData = { ...d, orders: d.orders.map((o) => (o.id === a.orderId ? { ...o, status: a.status } : o)) };
      // Cancelling a held order puts the units back on the shelf.
      if (a.status === "Cancelled" && (order.status === "Reserved" || order.status === "Ready")) {
        const inventory = { ...next.inventory };
        const updatedAt = { ...next.updatedAt };
        const movements: Movement[] = [];
        for (const line of order.items) {
          const k = invKey(order.storeId, line.productId);
          inventory[k] = (inventory[k] ?? 0) + line.qty;
          updatedAt[k] = at;
          movements.push({
            id: mvId(), at, storeId: order.storeId, productId: line.productId, type: "release",
            delta: line.qty, qtyAfter: inventory[k], note: `${order.id} cancelled`,
          });
        }
        next = { ...next, inventory, updatedAt, movements: [...movements, ...next.movements].slice(0, 400) };
        for (const line of order.items) next = { ...next, alerts: checkAlerts(next, line.productId, order.storeId, at) };
      }
      return next;
    }
    case "toggle-alert": {
      const exists = d.alerts.some((x) => x.productId === a.productId);
      return {
        ...d,
        alerts: exists ? d.alerts.filter((x) => x.productId !== a.productId) : [{ productId: a.productId, createdAt: at }, ...d.alerts],
      };
    }
    case "locality":
      return { ...d, localityId: a.id };
    case "reset":
      return a.data;
  }
}

export type ReserveResult = { ok: true; order: Order } | { ok: false; available: number };

interface DemoApi {
  data: DemoData;
  locality: Locality;
  qty: (storeId: string, productId: string) => number;
  totalQty: (productId: string) => number;
  setStock: (storeId: string, productId: string, qty: number, note?: string) => void;
  restock: (storeId: string, productId: string, amount: number) => void;
  reserve: (input: { storeId: string; productId: string; qty: number; customer: string; slot: string }) => ReserveResult;
  setOrderStatus: (orderId: string, status: OrderStatus) => void;
  toggleAlert: (productId: string) => void;
  hasAlert: (productId: string) => boolean;
  setLocality: (id: string) => void;
  reset: () => void;
}

const Ctx = createContext<DemoApi | null>(null);

export function useDemo() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDemo must be used inside <DemoProvider>");
  return v;
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const [data, dispatch] = useReducer(reducer, undefined, loadData);
  const ref = useRef(data);
  ref.current = data;
  const toast = useToast();

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked: the demo still works for this visit */
    }
  }, [data]);

  // Toast once for each back-in-stock alert that fires.
  const notified = useRef(new Set(data.alerts.filter((a) => a.notifiedAt).map((a) => a.productId)));
  useEffect(() => {
    for (const a of data.alerts) {
      if (a.notifiedAt && !notified.current.has(a.productId)) {
        notified.current.add(a.productId);
        const p = productById(a.productId);
        const s = a.notifiedStoreId ? storeById(a.notifiedStoreId) : undefined;
        toast({ tone: "alert", title: `Back in stock: ${p?.name}`, body: s ? `Available now at ${s.name}, ${s.area}.` : undefined });
      }
    }
    for (const id of [...notified.current]) if (!data.alerts.some((a) => a.productId === id && a.notifiedAt)) notified.current.delete(id);
  }, [data.alerts, toast]);

  const qty = useCallback((s: string, p: string) => data.inventory[invKey(s, p)] ?? 0, [data.inventory]);
  const totalQty = useCallback((p: string) => STORES.reduce((n, s) => n + (data.inventory[invKey(s.id, p)] ?? 0), 0), [data.inventory]);

  const api = useMemo<DemoApi>(
    () => ({
      data,
      locality: LOCALITIES.find((l) => l.id === data.localityId) ?? LOCALITIES[0],
      qty,
      totalQty,
      setStock: (storeId, productId, q, note) =>
        dispatch({ type: "set-stock", storeId, productId, qty: q, kind: "adjustment", note: note ?? "Manual count" }),
      restock: (storeId, productId, amount) =>
        dispatch({
          type: "set-stock", storeId, productId, kind: "restock", note: "Restock",
          qty: (ref.current.inventory[invKey(storeId, productId)] ?? 0) + amount,
        }),
      reserve: ({ storeId, productId, qty: q, customer, slot }) => {
        const available = ref.current.inventory[invKey(storeId, productId)] ?? 0;
        if (available < q) return { ok: false, available };
        const product = productById(productId)!;
        const order: Order = {
          id: `ORD-${Date.now().toString().slice(-5)}`,
          pickupCode: pickupCode(Math.random),
          storeId,
          customer: customer.trim() || "Guest",
          items: [{ productId, qty: q, price: product.price }],
          status: "Reserved",
          channel: "Pickup",
          mine: true,
          pickupSlot: slot,
          createdAt: new Date().toISOString(),
        };
        dispatch({ type: "reserve", order });
        return { ok: true, order };
      },
      setOrderStatus: (orderId, status) => dispatch({ type: "order-status", orderId, status }),
      toggleAlert: (productId) => dispatch({ type: "toggle-alert", productId }),
      hasAlert: (productId) => data.alerts.some((a) => a.productId === productId),
      setLocality: (id) => dispatch({ type: "locality", id }),
      reset: () => {
        notified.current.clear();
        dispatch({ type: "reset", data: freshData() });
      },
    }),
    [data, qty, totalQty],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Stock status for one store, using the product's reorder level. */
export function stockStatus(qty: number, reorderLevel: number): "out" | "low" | "ok" {
  if (qty <= 0) return "out";
  if (qty <= reorderLevel) return "low";
  return "ok";
}

export const ALL_PRODUCTS = PRODUCTS;
