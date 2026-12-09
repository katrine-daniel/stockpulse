import { useEffect, useMemo, useState } from "react";
import { PRODUCTS } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import type { CategoryId } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { computeAnalytics, computeStockouts, type Analytics, type Stockout } from "../state/logic.ts";
import { rankProducts } from "../state/search.ts";
import { nearestInStock } from "./availability.ts";
import { api } from "./api.ts";

export type Sort = "nearest" | "price-asc" | "price-desc" | "name";
interface Remote<T> { value: T | null; loading: boolean; error: string | null; retry: () => void }

/**
 * Product search. With the API, results come from GET /api/products/search (debounced);
 * offline, the same matching (state/search.ts) runs on local data. Returns product ids in result order.
 */
export function useProductSearch(q: { query: string; category: CategoryId | "all"; inStock: boolean; sort: Sort; limit?: number; enabled?: boolean }): Remote<string[]> {
  const { mode, data, locality } = useDemo();
  const [state, setState] = useState<{ value: string[] | null; loading: boolean; error: string | null }>({ value: null, loading: true, error: null });
  const [attempt, setAttempt] = useState(0);
  const query = q.query.trim();

  useEffect(() => {
    if (mode === "connecting" || q.enabled === false) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    if (mode === "offline") {
      // Short pause so filtering feels the same as a network search.
      const t = setTimeout(() => {
        // Same matching and relevance as the API (state/search.ts): aliases, typos, then nearest.
        const rows = rankProducts(PRODUCTS.filter((p) => q.category === "all" || p.category === q.category), query)
          .map(({ product: p, match }) => ({ p, score: match.score, near: nearestInStock(p.id, data, locality) }))
          .filter((r) => !q.inStock || r.near);
        rows.sort((a, b) => {
          if (q.sort === "price-asc") return a.p.price - b.p.price;
          if (q.sort === "price-desc") return b.p.price - a.p.price;
          if (q.sort === "name") return a.p.name.localeCompare(b.p.name);
          if (query && a.score !== b.score) return a.score - b.score;
          return (a.near?.distance ?? 99) - (b.near?.distance ?? 99) || a.p.name.localeCompare(b.p.name);
        });
        setState({ value: rows.slice(0, q.limit ?? 100).map((r) => r.p.id), loading: false, error: null });
      }, 200);
      return () => clearTimeout(t);
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const params = new URLSearchParams({ lat: String(locality.lat), lng: String(locality.lng), sort: query && q.sort === "nearest" ? "relevance" : q.sort, limit: String(q.limit ?? 100) });
      if (query) params.set("q", query);
      if (q.category !== "all") params.set("category", q.category);
      if (q.inStock) params.set("inStock", "true");
      try {
        const rows = await api<{ product: { id: string } }[]>(`/api/products/search?${params}`, { signal: ctrl.signal });
        setState({ value: rows.map((r) => r.product.id), loading: false, error: null });
      } catch (e) {
        if (!ctrl.signal.aborted) setState({ value: null, loading: false, error: e instanceof Error ? e.message : "Search failed." });
      }
    }, query ? 220 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // Offline results also depend on stock, so re-run when it changes. The locality is keyed by id and
    // `data` only by its inventory, so other changes (alerts, orders) don't re-run the search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, query, q.category, q.inStock, q.sort, q.limit, q.enabled, locality.id, attempt, mode === "offline" ? data.inventory : null]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** Retailer analytics: GET /api/analytics (and /stockouts) with the API, local calculation offline. */
export function useAnalytics(scope: string): Remote<{ analytics: Analytics; stockouts: { stockouts: Stockout[]; totals: { slots: number; estimatedLostUnits: number; estimatedLostRevenue: number } } }> {
  const { mode, data } = useDemo();
  const ids = useMemo(() => (scope === "all" ? STORES.map((s) => s.id) : [scope]), [scope]);
  const local = useMemo(
    () => (mode === "offline" ? { analytics: computeAnalytics(data, ids), stockouts: computeStockouts(data, ids) } : null),
    [mode, data, ids],
  );
  const [remote, setRemote] = useState<{ value: ReturnType<typeof useAnalytics>["value"]; loading: boolean; error: string | null }>({ value: null, loading: true, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (mode !== "api") return;
    const ctrl = new AbortController();
    setRemote((r) => ({ ...r, loading: true, error: null }));
    // Debounced so a burst of stock changes triggers one refresh.
    const t = setTimeout(async () => {
      try {
        const [analytics, stockouts] = await Promise.all([
          api<Analytics>(`/api/analytics?storeId=${scope}`, { signal: ctrl.signal }),
          api<{ stockouts: Stockout[]; totals: { slots: number; estimatedLostUnits: number; estimatedLostRevenue: number } }>(`/api/analytics/stockouts?storeId=${scope}`, { signal: ctrl.signal }),
        ]);
        setRemote({ value: { analytics, stockouts }, loading: false, error: null });
      } catch (e) {
        if (!ctrl.signal.aborted) setRemote((r) => ({ ...r, loading: false, error: e instanceof Error ? e.message : "Couldn't load analytics." }));
      }
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [mode, scope, attempt, data.inventory, data.orders]);

  if (local) return { value: local, loading: false, error: null, retry: () => {} };
  return { ...remote, retry: () => setAttempt((n) => n + 1) };
}
