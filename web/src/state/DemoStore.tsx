import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { productById } from "../data/products.ts";
import { LOCALITIES, STORES, storeById } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { Locality, Order, OrderStatus } from "../data/types.ts";
import { useToast } from "../components/Toast.tsx";
import { API_URL, ApiError, api, getClientId, newIdempotencyKey } from "../lib/api.ts";
import { getSession, useSession } from "../lib/auth.ts"; // also registers the sign-in token for retailer requests
import { fromApiSnapshot, mergeOrder, toAlert, type InventoryDto, type MovementDto, type NotificationDto } from "../lib/snapshot.ts";
import { freshData, parseSaved, reducer, reserve as reserveLocal, type Action, type DemoData, type ReserveInput, type ReserveResult } from "./logic.ts";

export type { DemoData, ReserveResult } from "./logic.ts";
export { stockStatus } from "./logic.ts";

const STORAGE_KEY = "stockpulse-demo-v2";
const LOCALITY_KEY = "stockpulse-locality";

/**
 * "api": data comes from the StockPulse server and every change is saved there.
 * "offline": no server configured or reachable; the demo runs on local sample data in this browser.
 */
export type Mode = "connecting" | "api" | "offline";

export type ReserveOutcome = ReserveResult | { ok: false; available: number; reason: "error"; message: string };

type ServerEvent =
  | { type: "inventory"; inventory: InventoryDto; movement: MovementDto }
  | { type: "reservation"; reservation: Order }
  | { type: "notification"; notification: NotificationDto };

function loadLocal(): DemoData {
  try {
    return parseSaved(localStorage.getItem(STORAGE_KEY));
  } catch {
    return freshData(); // storage blocked (private mode)
  }
}

/** Loads everything the screens need from the API in one go. */
async function loadSnapshot() {
  const [inventory, orders, movements, alerts] = await Promise.all([
    api<InventoryDto[]>("/api/inventory"),
    api<Order[]>("/api/reservations?limit=500", { auth: "optional" }),
    api<MovementDto[]>("/api/movements?days=8&limit=5000"),
    api<NotificationDto[]>("/api/notifications"),
  ]);
  return { inventory, orders, movements, alerts };
}

interface DemoApi {
  mode: Mode;
  /** In API mode: whether the live update connection is up. False while it reconnects. */
  live: boolean;
  /** Why the app is offline when a server was configured, or null. */
  apiError: string | null;
  data: DemoData;
  locality: Locality;
  qty: (storeId: string, productId: string) => number;
  totalQty: (productId: string) => number;
  setStock: (storeId: string, productId: string, qty: number, note?: string) => Promise<void>;
  /** Resolves true once saved (false after showing why it failed). */
  restock: (storeId: string, productId: string, amount: number) => Promise<boolean>;
  reserve: (input: ReserveInput) => Promise<ReserveOutcome>;
  setOrderStatus: (orderId: string, status: OrderStatus) => Promise<boolean>;
  toggleAlert: (productId: string) => Promise<void>;
  hasAlert: (productId: string) => boolean;
  setLocality: (id: string) => void;
  /** Offline: back to the starting sample data. API: reload everything from the server. */
  reset: () => Promise<void>;
  retry: () => void;
  goOffline: () => void;
}

const Ctx = createContext<DemoApi | null>(null);

export function useDemo() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDemo must be used inside <DemoProvider>");
  return v;
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(API_URL ? "connecting" : "offline");
  const [apiError, setApiError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useReducer((_: DemoData, next: DemoData) => next, undefined, loadLocal);
  // `latest` is the source of truth: every change applies to it synchronously, so two actions in
  // the same tick (two reservations for the last unit, say) see each other.
  const latest = useRef(data);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const invIds = useRef(new Map<string, number>());
  const toast = useToast();

  const commit = useCallback((next: DemoData) => {
    if (next !== latest.current) {
      latest.current = next;
      setData(next);
    }
  }, []);
  const apply = useCallback((action: Action) => commit(reducer(latest.current, action)), [commit]);

  /* ---------- server sync ---------- */

  const applyInventory = useCallback((inv: InventoryDto, mv?: MovementDto) => {
    const d = latest.current;
    const k = invKey(inv.storeId, inv.productId);
    invIds.current.set(k, inv.id);
    let movements = d.movements;
    if (mv && !movements.some((m) => m.id === mv.id)) movements = [mv, ...movements].slice(0, 2000);
    let alerts = d.alerts;
    if (inv.qty > 0 && alerts.some((a) => a.productId === inv.productId && !a.notifiedAt)) {
      alerts = alerts.map((a) => (a.productId === inv.productId && !a.notifiedAt ? { ...a, notifiedAt: inv.updatedAt, notifiedStoreId: inv.storeId } : a));
    }
    commit({ ...d, inventory: { ...d.inventory, [k]: inv.qty }, updatedAt: { ...d.updatedAt, [k]: inv.updatedAt }, movements, alerts });
  }, [commit]);

  const applyOrder = useCallback((o: Order) => {
    const d = latest.current;
    const existing = d.orders.find((x) => x.id === o.id);
    const merged = mergeOrder(existing, o);
    commit({ ...d, orders: existing ? d.orders.map((x) => (x.id === o.id ? merged : x)) : [merged, ...d.orders] });
  }, [commit]);

  /** A new reservation arrived in its public view: a signed-in retailer for its store fetches the full one. */
  const fetchOrderDetails = useCallback(async (o: Order) => {
    const user = getSession()?.user;
    if (!o.redacted || !user || (user.role !== "admin" && user.storeId !== o.storeId)) return;
    try {
      applyOrder(await api<Order>(`/api/reservations/${o.id}`, { auth: "optional" }));
    } catch { /* the public view stays */ }
  }, [applyOrder]);

  // Signing in or out changes which reservation details the server shows: reload them.
  const { session } = useSession();
  const sessionToken = session?.token ?? null;
  const firstToken = useRef(sessionToken);
  useEffect(() => {
    if (mode !== "api" || sessionToken === firstToken.current) return;
    firstToken.current = sessionToken;
    let cancelled = false;
    api<Order[]>("/api/reservations?limit=500", { auth: "optional" })
      .then((orders) => {
        if (cancelled) return;
        const d = latest.current;
        const mine = new Set(d.orders.filter((o) => o.mine).map((o) => o.id));
        commit({ ...d, orders: orders.map((o) => ({ ...o, mine: o.mine || mine.has(o.id) })) });
      })
      .catch(() => { /* keep what we have; the next resync reloads */ });
    return () => { cancelled = true; };
  }, [sessionToken, mode, commit]);

  const refreshProduct = useCallback(async (productId: string) => {
    const rows = await api<InventoryDto[]>(`/api/inventory/${productId}`);
    for (const r of rows) applyInventory(r);
  }, [applyInventory]);

  // Connect: check the server, then load everything the screens need from it.
  useEffect(() => {
    if (!API_URL || mode === "offline") return;
    let cancelled = false;
    let es: EventSource | null = null;
    (async () => {
      try {
        await api("/health", { timeoutMs: 60_000 }); // free hosting can take ~50 s to wake up
        const snapshot = await loadSnapshot();
        if (cancelled) return;
        let localityId = LOCALITIES[0].id;
        try {
          localityId = localStorage.getItem(LOCALITY_KEY) ?? localityId;
        } catch { /* default */ }
        const first = fromApiSnapshot(snapshot, localityId);
        invIds.current = first.inventoryIds;
        commit(first.data);
        setApiError(null);
        setMode("api");

        // Live updates from the server (stock changes, reservations, this browser's alerts).
        // EventSource reconnects by itself, but events sent while it was down are lost, so every
        // reconnect reloads the full snapshot before trusting the stream again.
        setLive(true);
        es = new EventSource(`${API_URL}/api/events?clientId=${encodeURIComponent(getClientId())}`);
        let openedBefore = false;
        es.onopen = async () => {
          if (openedBefore) {
            try {
              const fresh = fromApiSnapshot(await loadSnapshot(), latest.current.localityId);
              if (cancelled) return;
              invIds.current = fresh.inventoryIds;
              commit(fresh.data);
            } catch {
              return; // server still waking up: stay "reconnecting" until the next open
            }
          }
          openedBefore = true;
          setLive(true);
        };
        es.onerror = () => setLive(false);
        es.onmessage = (e) => {
          const ev = JSON.parse(e.data) as ServerEvent;
          if (ev.type === "inventory") applyInventory(ev.inventory, ev.movement);
          else if (ev.type === "reservation") {
            const isNew = !latest.current.orders.some((o) => o.id === ev.reservation.id);
            applyOrder(ev.reservation);
            if (isNew) void fetchOrderDetails(ev.reservation);
          }
          else if (ev.type === "notification") {
            const d = latest.current;
            commit({ ...d, alerts: d.alerts.some((a) => a.productId === ev.notification.productId) ? d.alerts.map((a) => (a.productId === ev.notification.productId ? toAlert(ev.notification) : a)) : d.alerts });
          }
        };
      } catch (e) {
        if (cancelled) return;
        setApiError(e instanceof Error ? e.message : "Can't reach the StockPulse server.");
        commit(loadLocal());
        setMode("offline");
      }
    })();
    return () => {
      cancelled = true;
      es?.close();
      setLive(false);
    };
    // Connect once per `attempt` (the Retry button). The callbacks it uses read `latest`, so they are
    // never stale, and a change of `mode` must not reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Offline only: keep the local copy and release expired local holds.
  useEffect(() => {
    if (mode !== "offline") return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch { /* storage full or blocked */ }
  }, [data, mode]);
  useEffect(() => {
    if (mode !== "offline") return;
    const tick = () => apply({ type: "expire", at: new Date().toISOString() });
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [apply, mode]);

  /* ---------- toasts for alerts and expired holds ---------- */

  const notified = useRef(new Set<string>());
  const primed = useRef(false);
  useEffect(() => {
    if (mode === "connecting") return;
    // Alerts that were already notified before this visit don't toast again.
    if (!primed.current) {
      for (const a of data.alerts) if (a.notifiedAt) notified.current.add(a.productId);
      for (const o of data.orders) if (o.status === "Expired") notified.current.add(`exp:${o.id}`);
      primed.current = true;
      return;
    }
    for (const a of data.alerts) {
      if (a.notifiedAt && !notified.current.has(a.productId)) {
        notified.current.add(a.productId);
        const s = a.notifiedStoreId ? storeById(a.notifiedStoreId) : undefined;
        toast({ tone: "alert", title: `Back in stock: ${productById(a.productId)?.name}`, body: s ? `Available now at ${s.name}, ${s.area}.` : undefined });
      }
    }
    for (const id of [...notified.current]) if (!id.startsWith("exp:") && !data.alerts.some((a) => a.productId === id && a.notifiedAt)) notified.current.delete(id);
    for (const o of data.orders) {
      if (o.status === "Expired" && o.mine && !notified.current.has(`exp:${o.id}`)) {
        notified.current.add(`exp:${o.id}`);
        toast({ tone: "info", title: `Pickup ${o.pickupCode} expired`, body: "The hold ran out and the items went back on the shelf." });
      }
    }
  }, [data.alerts, data.orders, mode, toast]);

  /* ---------- actions ---------- */

  const fail = useCallback((e: unknown, title: string) => {
    if (e instanceof ApiError && e.status === 401) return toast({ tone: "info", title: "Please sign in again", body: e.message });
    if (e instanceof ApiError && e.status === 403) return toast({ tone: "info", title: "Not allowed for this account", body: `${e.message} Sign in with an account for this store.` });
    toast({ tone: "info", title, body: e instanceof Error ? e.message : "Please try again." });
  }, [toast]);

  const qty = useCallback((s: string, p: string) => data.inventory[invKey(s, p)] ?? 0, [data.inventory]);
  const totalQty = useCallback((p: string) => STORES.reduce((n, s) => n + (data.inventory[invKey(s.id, p)] ?? 0), 0), [data.inventory]);

  const api_ = useMemo<DemoApi>(() => {
    const at = () => new Date().toISOString();
    const online = () => modeRef.current === "api";

    const patchInventory = async (storeId: string, productId: string, body: object) => {
      const id = invIds.current.get(invKey(storeId, productId));
      if (!id) throw new ApiError(404, "not_found", "That stock record isn't loaded yet.");
      const r = await api<{ inventory: InventoryDto; movement: MovementDto }>(`/api/inventory/${id}`, { method: "PATCH", body, auth: true });
      applyInventory(r.inventory, r.movement);
    };

    return {
      mode,
      live,
      apiError,
      data,
      locality: LOCALITIES.find((l) => l.id === data.localityId) ?? LOCALITIES[0],
      qty,
      totalQty,
      setStock: async (storeId, productId, q, note) => {
        if (!online()) return apply({ type: "set-stock", storeId, productId, qty: q, kind: "adjustment", note: note ?? "Manual count", at: at() });
        try {
          await patchInventory(storeId, productId, { qty: q, ...(note ? { note } : {}) });
        } catch (e) {
          fail(e, "Couldn't save the new count");
        }
      },
      restock: async (storeId, productId, amount) => {
        if (!online()) {
          apply({ type: "set-stock", storeId, productId, kind: "restock", note: "Restock", at: at(), qty: (latest.current.inventory[invKey(storeId, productId)] ?? 0) + amount });
          return true;
        }
        try {
          await patchInventory(storeId, productId, { delta: amount, reason: "restock" });
          return true;
        } catch (e) {
          fail(e, "Couldn't restock");
          return false;
        }
      },
      reserve: async (input) => {
        if (!online()) {
          const { data: next, result } = reserveLocal(latest.current, input);
          if (result.ok) commit(next);
          return result;
        }
        const key = newIdempotencyKey();
        const body = { storeId: input.storeId, productId: input.productId, qty: input.qty, customer: input.customer, pickupSlot: input.slot };
        // One retry with the same key on a network error: safe, because the key makes it idempotent.
        for (let tryNo = 0; ; tryNo++) {
          try {
            const order = await api<Order>("/api/reservations", { method: "POST", body, headers: { "Idempotency-Key": key } });
            applyOrder({ ...order, mine: true });
            await refreshProduct(input.productId).catch(() => {});
            return { ok: true, order: { ...order, mine: true } };
          } catch (e) {
            if (e instanceof ApiError && e.code === "insufficient_stock") {
              await refreshProduct(input.productId).catch(() => {});
              return { ok: false, available: Number(e.details?.available ?? 0), reason: "out_of_stock" };
            }
            if (e instanceof ApiError && e.status === 0 && tryNo === 0) continue;
            return { ok: false, available: latest.current.inventory[invKey(input.storeId, input.productId)] ?? 0, reason: "error", message: e instanceof Error ? e.message : "Please try again." };
          }
        }
      },
      setOrderStatus: async (orderId, status) => {
        if (!online()) {
          apply({ type: "order-status", orderId, status, at: at() });
          return true;
        }
        try {
          const order = status === "Cancelled"
            ? await api<Order>(`/api/reservations/${orderId}`, { method: "DELETE", auth: true })
            : await api<Order>(`/api/reservations/${orderId}`, { method: "PATCH", body: { status }, auth: true });
          applyOrder(order);
          if (status === "Cancelled") await Promise.all(order.items.map((l) => refreshProduct(l.productId))).catch(() => {});
          return true;
        } catch (e) {
          fail(e, status === "Cancelled" ? "Couldn't cancel" : "Couldn't update the order");
          return false;
        }
      },
      toggleAlert: async (productId) => {
        if (!online()) return apply({ type: "toggle-alert", productId, at: at() });
        const existing = latest.current.alerts.find((a) => a.productId === productId);
        try {
          if (existing?.id) {
            await api(`/api/notifications/${existing.id}`, { method: "DELETE" });
            commit({ ...latest.current, alerts: latest.current.alerts.filter((a) => a.productId !== productId) });
          } else {
            const n = await api<NotificationDto>("/api/notifications", { method: "POST", body: { productId } });
            if (n.notifiedAt) notified.current.add(productId); // already in stock: no "back in stock" toast
            commit({ ...latest.current, alerts: [toAlert(n), ...latest.current.alerts.filter((a) => a.productId !== productId)] });
          }
        } catch (e) {
          fail(e, "Couldn't update the alert");
        }
      },
      hasAlert: (productId) => data.alerts.some((a) => a.productId === productId),
      setLocality: (id) => {
        try {
          localStorage.setItem(LOCALITY_KEY, id);
        } catch { /* fine */ }
        apply({ type: "locality", id });
      },
      reset: async () => {
        if (online()) {
          setAttempt((n) => n + 1);
          return;
        }
        notified.current.clear();
        apply({ type: "reset", data: freshData() });
      },
      retry: () => {
        setMode("connecting");
        setAttempt((n) => n + 1);
      },
      goOffline: () => {
        setApiError("You chose the offline demo.");
        commit(loadLocal());
        setMode("offline");
      },
    };
  }, [mode, live, apiError, data, qty, totalQty, apply, commit, applyInventory, applyOrder, refreshProduct, fail]);

  return <Ctx.Provider value={api_}>{children}</Ctx.Provider>;
}
