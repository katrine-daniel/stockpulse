import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { productById } from "../data/products.ts";
import { LOCALITIES, STORES, storeById } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { Locality, OrderStatus } from "../data/types.ts";
import { useToast } from "../components/Toast.tsx";
import { freshData, parseSaved, reducer, reserve as reserveLogic, type Action, type DemoData, type ReserveInput, type ReserveResult } from "./logic.ts";

export type { DemoData, ReserveResult } from "./logic.ts";
export { stockStatus } from "./logic.ts";

const STORAGE_KEY = "stockpulse-demo-v2";

function loadData(): DemoData {
  try {
    return parseSaved(localStorage.getItem(STORAGE_KEY));
  } catch {
    return freshData(); // storage blocked (private mode)
  }
}

interface DemoApi {
  data: DemoData;
  locality: Locality;
  qty: (storeId: string, productId: string) => number;
  totalQty: (productId: string) => number;
  setStock: (storeId: string, productId: string, qty: number, note?: string) => void;
  restock: (storeId: string, productId: string, amount: number) => void;
  reserve: (input: ReserveInput) => ReserveResult;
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
  const [data, setData] = useReducer((_: DemoData, next: DemoData) => next, undefined, loadData);
  // `latest` is the source of truth. Every change is applied to it synchronously, so two actions
  // in the same tick (e.g. two reservations for the last unit) see each other and can't oversell.
  const latest = useRef(data);
  const toast = useToast();

  const apply = useCallback((action: Action) => {
    const next = reducer(latest.current, action);
    if (next !== latest.current) {
      latest.current = next;
      setData(next);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked: the demo still works for this visit */
    }
  }, [data]);

  // Release pickup holds whose time ran out, now and every 30 seconds.
  useEffect(() => {
    const tick = () => apply({ type: "expire", at: new Date().toISOString() });
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [apply]);

  // Toast once for each back-in-stock alert that fires, and for holds that expire.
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

  const expiredSeen = useRef(new Set(data.orders.filter((o) => o.status === "Expired").map((o) => o.id)));
  useEffect(() => {
    for (const o of data.orders) {
      if (o.status === "Expired" && !expiredSeen.current.has(o.id)) {
        expiredSeen.current.add(o.id);
        if (o.mine) toast({ tone: "info", title: `Pickup ${o.pickupCode} expired`, body: "The hold ran out and the items went back on the shelf." });
      }
    }
  }, [data.orders, toast]);

  const qty = useCallback((s: string, p: string) => data.inventory[invKey(s, p)] ?? 0, [data.inventory]);
  const totalQty = useCallback((p: string) => STORES.reduce((n, s) => n + (data.inventory[invKey(s.id, p)] ?? 0), 0), [data.inventory]);

  const api = useMemo<DemoApi>(() => {
    const at = () => new Date().toISOString();
    return {
      data,
      locality: LOCALITIES.find((l) => l.id === data.localityId) ?? LOCALITIES[0],
      qty,
      totalQty,
      setStock: (storeId, productId, q, note) => apply({ type: "set-stock", storeId, productId, qty: q, kind: "adjustment", note: note ?? "Manual count", at: at() }),
      restock: (storeId, productId, amount) =>
        apply({ type: "set-stock", storeId, productId, kind: "restock", note: "Restock", at: at(), qty: (latest.current.inventory[invKey(storeId, productId)] ?? 0) + amount }),
      reserve: (input) => {
        const { data: next, result } = reserveLogic(latest.current, input);
        if (result.ok) {
          latest.current = next;
          setData(next);
        }
        return result;
      },
      setOrderStatus: (orderId, status) => apply({ type: "order-status", orderId, status, at: at() }),
      toggleAlert: (productId) => apply({ type: "toggle-alert", productId, at: at() }),
      hasAlert: (productId) => data.alerts.some((a) => a.productId === productId),
      setLocality: (id) => apply({ type: "locality", id }),
      reset: () => {
        notified.current.clear();
        apply({ type: "reset", data: freshData() });
      },
    };
  }, [data, qty, totalQty, apply]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
