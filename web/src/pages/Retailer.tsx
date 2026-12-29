import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight, ArrowUpRight, Boxes, ChevronRight, CircleCheck, History, KeyRound, Layers, LogOut, Minus, PackageCheck, Plus, RefreshCw, Search, Store as StoreIcon, TriangleAlert, UserRound, X,
} from "lucide-react";
import { CATEGORIES, PRODUCTS, categoryById, productById } from "../data/products.ts";
import { STORES, storeById } from "../data/stores.ts";
import type { CategoryId, MovementType, Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { dailySales, stockHistory, stockStatus } from "../state/logic.ts";
import { useAnalytics } from "../lib/useRemote.ts";
import { clockTime, compactInr, cx, inr, num, timeAgo } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { HBars, HealthDonut, HistoryChart, MovementChart } from "../components/Charts.tsx";
import { Button, Card, EmptyState, FreshnessTag, Pill, ProductImage, SampleBadge, Segmented, SectionTitle, Skeleton, Stat, StockBadge, inputBase, inputClass } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";
import { ApiError } from "../lib/api.ts";
import { signIn, signOut, useSession } from "../lib/auth.ts";
import { DEMO_ACCOUNTS, manageableStores, type SessionUser } from "../lib/session.ts";

type Scope = "all" | string;
type StatusFilter = "all" | "low" | "out";
type OrderFilter = "open" | "all" | "Completed" | "Cancelled" | "Expired";

function QtyEditor({ storeId, product }: { storeId: string; product: Product }) {
  const { qty, setStock } = useDemo();
  const current = qty(storeId, product.id);
  const [draft, setDraft] = useState(String(current));
  const [error, setError] = useState(false);
  useEffect(() => setDraft(String(current)), [current]);

  const commit = (raw: string) => {
    const v = Number(raw);
    if (raw === "" || !Number.isInteger(v) || v < 0 || v > 9999) {
      setError(true);
      setDraft(String(current));
      setTimeout(() => setError(false), 1500);
      return;
    }
    if (v !== current) setStock(storeId, product.id, v);
  };

  return (
    <div className={cx("inline-flex items-center rounded-md border bg-white", error ? "border-rose-400" : "border-slate-300")} title={error ? "Enter a whole number from 0 to 9999" : undefined}>
      <button className="grid size-8 place-items-center text-slate-500 hover:text-brand-700 disabled:text-slate-300" disabled={current <= 0} onClick={() => commit(String(current - 1))} aria-label={`Remove one ${product.name}`}>
        <Minus className="size-3.5" />
      </button>
      <input
        id={`qty-${storeId}-${product.id}`}
        inputMode="numeric"
        aria-label={`Quantity of ${product.name}`}
        aria-invalid={error}
        className="h-8 w-11 border-x border-slate-200 bg-transparent text-center text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand-600"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <button className="grid size-8 place-items-center text-slate-500 hover:text-brand-700" onClick={() => commit(String(current + 1))} aria-label={`Add one ${product.name}`}>
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

const MOVE_LABEL: Record<MovementType, string> = {
  sale: "Sale", restock: "Restock", adjustment: "Count adjusted", reservation: "Reserved for pickup", release: "Hold released",
};

const ORDER_TONE = { Reserved: "brand", Ready: "green", Completed: "neutral", Cancelled: "rose", Expired: "amber" } as const;

/** Side panel: one product's stock over 7 days, its sales rate and every recent change. */
function ProductHistory({ product, storeIds, onClose }: { product: Product; storeIds: string[]; onClose: () => void }) {
  const { data } = useDemo();
  const now = Date.now();
  // Keyed by the store list's contents (a new array each render) and not by `now`, which changes every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const h = useMemo(() => stockHistory(data, product.id, storeIds, now), [data, product.id, storeIds.join()]);
  const perDay = storeIds.reduce((n, s) => n + dailySales(data, s, product.id, now), 0);
  const onHand = h.points.at(-1)?.level ?? 0;
  const labels = h.points.map((_, i) => (i === h.points.length - 1 ? "Today" : new Date(now - (h.points.length - 1 - i) * 86_400_000).toLocaleDateString("en-IN", { weekday: "short" })));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-labelledby="history-title" className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-start gap-3 border-b border-slate-100 p-5">
          <ProductImage product={product} size="sm" />
          <div className="min-w-0 flex-1">
            <h2 id="history-title" className="font-semibold">{product.name}</h2>
            <p className="text-sm text-slate-500">{product.sku} · {storeIds.length === 1 ? storeById(storeIds[0]).name : "All stores"}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close"><X className="size-5" /></button>
        </div>
        <dl className="grid grid-cols-3 gap-px border-b border-slate-100 bg-slate-100 [&>div]:bg-white">
          <div className="px-5 py-3"><dt className="text-xs text-slate-500">On hand</dt><dd className="text-lg font-semibold tabular-nums">{onHand}</dd></div>
          <div className="px-5 py-3"><dt className="text-xs text-slate-500">Sells per day</dt><dd className="text-lg font-semibold tabular-nums">{perDay.toFixed(1)}</dd></div>
          <div className="px-5 py-3"><dt className="text-xs text-slate-500">Days of cover</dt><dd className="text-lg font-semibold tabular-nums">{perDay > 0 ? (onHand / perDay).toFixed(1) : "–"}</dd></div>
        </dl>
        <div className="border-b border-slate-100 p-5">
          <p className="text-sm font-medium text-slate-700">Stock level, last 7 days</p>
          <div className="mt-2"><HistoryChart points={h.points.map((p) => p.level)} reorderLevel={product.reorderLevel * storeIds.length} labels={labels} /></div>
        </div>
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <p className="text-sm font-medium text-slate-700">Stock changes</p>
          <SampleBadge />
        </div>
        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {h.moves.length === 0 && <li className="p-8 text-center text-sm text-slate-500">No changes in the last week.</li>}
          {h.moves.slice(0, 40).map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-5 py-2.5">
              <span className={cx("grid size-7 shrink-0 place-items-center rounded-md", m.delta > 0 ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-500")}>
                {m.delta > 0 ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-slate-900">{MOVE_LABEL[m.type]}{storeIds.length > 1 && ` · ${storeById(m.storeId).area}`}</p>
                <p className="truncate text-xs text-slate-500">{timeAgo(m.at)}{m.note ? ` · ${m.note}` : ""}</p>
              </div>
              <span className={cx("text-sm font-semibold tabular-nums", m.delta > 0 ? "text-teal-700" : "text-slate-600")}>{m.delta > 0 ? "+" : ""}{m.delta}</span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

/** Sign-in card for API mode. The demo accounts are shown on purpose: they only exist in the demo database. */
function SignInCard({ reason }: { reason: string | null }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "Email or password is incorrect." : err instanceof Error ? err.message : "Couldn't sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const fillDemo = (who: string) => {
    setEmail(who);
    setPassword(DEMO_ACCOUNTS.password);
    setError(null);
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <Card className="p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-brand-50 text-brand-700"><KeyRound className="size-5" /></span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">Retailer</p>
            <h1 className="text-xl font-bold">Sign in to manage stock</h1>
          </div>
        </div>
        <p className="mt-3 text-sm text-slate-500">Stock counts and pickup orders can only be changed by the store's retailer or an admin.</p>
        {reason && <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{reason}</p>}
        <form className="mt-5 space-y-3" onSubmit={submit}>
          <label className="block text-sm font-medium text-slate-700">
            Email
            <input type="email" autoComplete="username" required className={cx(inputClass, "mt-1")} value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Password
            <input type="password" autoComplete="current-password" required className={cx(inputClass, "mt-1")} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>

        <div className="mt-6 rounded-lg border border-dashed border-teal-300 bg-teal-50/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-800">Demo accounts</p>
            <Pill tone="amber">Demo only</Pill>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Public sample logins for this portfolio demo, not real accounts. Password for all: <code className="rounded bg-white px-1 font-mono text-slate-800">{DEMO_ACCOUNTS.password}</code>
          </p>
          <ul className="mt-3 space-y-1.5 text-sm">
            <li className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate"><span className="font-mono text-[13px]">{DEMO_ACCOUNTS.admin}</span> <span className="text-slate-500">· all stores</span></span>
              <Button size="sm" variant="ghost" onClick={() => fillDemo(DEMO_ACCOUNTS.admin)}>Use</Button>
            </li>
            {STORES.map((st) => (
              <li key={st.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate"><span className="font-mono text-[13px]">{DEMO_ACCOUNTS.retailer(st.id)}</span> <span className="text-slate-500">· {st.name}</span></span>
                <Button size="sm" variant="ghost" onClick={() => fillDemo(DEMO_ACCOUNTS.retailer(st.id))}>Use</Button>
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </div>
  );
}

/** With the API, retailer actions need a sign-in; the offline demo stays open to everyone. */
export function Retailer() {
  const { mode } = useDemo();
  const { user, reason } = useSession();
  if (mode === "api" && !user) return <SignInCard reason={reason} />;
  return <Dashboard user={mode === "api" ? user : null} />;
}

function Dashboard({ user }: { user: SessionUser | null }) {
  const { data, qty, restock, setOrderStatus } = useDemo();
  const toast = useToast();
  // A store-scoped retailer only sees their own store; admins (and the offline demo) see all.
  const allowedIds = user ? manageableStores(user, STORES.map((s) => s.id)) : STORES.map((s) => s.id);
  const canSeeAll = allowedIds.length === STORES.length;
  const [scope, setScope] = useState<Scope>(allowedIds[0] ?? "s1");
  useEffect(() => {
    if (scope === "all" ? !canSeeAll : !allowedIds.includes(scope)) setScope(allowedIds[0] ?? "s1");
    // Keyed by the allowed stores' contents: `allowedIds` is a new array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedIds.join(), canSeeAll, scope]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("open");
  const [historyFor, setHistoryFor] = useState<Product | null>(null);

  const stores = scope === "all" ? STORES : [storeById(scope)];
  const storeIds = stores.map((s) => s.id);
  const idSet = new Set(storeIds);
  const single = scope !== "all";

  const rows = useMemo(
    () =>
      PRODUCTS.map((p) => {
        const inScope = scope === "all" ? STORES : [storeById(scope)];
        const perStore = inScope.map((s) => qty(s.id, p.id));
        const onHand = perStore.reduce((a, b) => a + b, 0);
        const storesOut = perStore.filter((q) => q === 0).length;
        const st = scope === "all" ? (onHand === 0 ? "out" : storesOut > 0 || onHand <= p.reorderLevel * inScope.length ? "low" : "ok") : stockStatus(onHand, p.reorderLevel);
        const updated = scope !== "all" ? data.updatedAt[`${scope}:${p.id}`] : undefined;
        return { p, onHand, storesOut, status: st as "ok" | "low" | "out", value: onHand * p.price, updated };
      }),
    [qty, data.updatedAt, scope],
  );

  // KPIs, charts and recommendations: GET /api/analytics with the API, the same calculation offline.
  const remote = useAnalytics(scope);
  const a = remote.value?.analytics;
  const stockouts = remote.value?.stockouts;
  const suggestions = (a?.restock ?? [])
    .map((r) => ({ ...r, product: productById(r.productId)! }))
    .filter((r) => r.product);
  const days = a?.salesByDay ?? [];
  const top = (a?.topProducts ?? []).slice(0, 5).map((t) => ({ product: productById(t.productId)!, units: t.units })).filter((t) => t.product);
  const kpi = { units: a?.kpis.units ?? 0, value: a?.kpis.inventoryValue ?? 0, ok: a?.health.ok ?? 0, low: a?.health.low ?? 0, out: a?.health.out ?? 0 };
  const pendingCount = a?.kpis.pendingReservations ?? 0;
  const readyCount = a?.kpis.readyReservations ?? 0;
  const weekRevenue = a?.weekRevenue ?? 0;
  const weekUnits = a?.weekUnits ?? 0;
  const byCategory = (a?.valueByCategory ?? []).map((c) => ({ label: categoryById(c.category as CategoryId)?.name ?? c.category, value: c.value }));
  const analyticsState = remote.error && !a ? "error" : !a ? "loading" : "ready";

  const q = query.trim().toLowerCase();
  const filtered = rows.filter(
    (r) => (category === "all" || r.p.category === category) && (status === "all" || r.status === status) && (!q || `${r.p.name} ${r.p.sku} ${r.p.brand}`.toLowerCase().includes(q)),
  );
  const lowCount = rows.filter((r) => r.status === "low").length;
  const outCount = rows.filter((r) => r.status === "out").length;

  const restockOne = async (storeId: string, p: Product, amount: number) => {
    if (await restock(storeId, p.id, amount)) toast({ tone: "success", title: `Restocked ${p.name}`, body: `+${amount} units at ${storeById(storeId).name}. Shoppers see it now.` });
  };

  const restockAll = async () => {
    if (!suggestions.length) return toast({ tone: "info", title: "Nothing to restock" });
    const results = await Promise.all(suggestions.map((s) => restock(s.storeId, s.product.id, s.suggested)));
    const done = suggestions.filter((_, i) => results[i]);
    const units = done.reduce((n, s) => n + s.suggested, 0);
    if (done.length) toast({ tone: "success", title: `Restocked ${done.length} items`, body: `${units} units added. Shoppers see the new counts.` });
  };

  const orders = data.orders
    .filter((o) => idSet.has(o.storeId))
    .filter((o) => (orderFilter === "all" ? true : orderFilter === "open" ? o.status === "Reserved" || o.status === "Ready" : o.status === orderFilter))
    .slice(0, 8);
  const movements = data.movements.filter((m) => idSet.has(m.storeId)).slice(0, 6);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Retailer"
        title="Inventory"
        sub="Stock, pickups and sales for your stores. Every change shows up in the shopper app straight away."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {user && (
              <div className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white pl-3 text-sm">
                <UserRound className="size-4 shrink-0 text-brand-500" />
                <span className="max-w-[18rem] truncate" title={user.email}>
                  <span className="font-medium text-slate-900">{user.email}</span>
                  <span className="text-slate-500"> · {user.role === "admin" ? "Admin, all stores" : "Retailer"}</span>
                </span>
                <button className="inline-flex h-full items-center gap-1.5 border-l border-slate-200 px-3 font-medium text-slate-600 hover:text-brand-700" onClick={() => signOut()}>
                  <LogOut className="size-4" /> Sign out
                </button>
              </div>
            )}
            <SampleBadge />
            <label className={cx(inputBase, "inline-flex h-10 items-center gap-2 focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-600/40")}>
              <StoreIcon className="size-4 shrink-0 text-brand-500" />
              <select id="retailer-store" aria-label="Store" className="bg-transparent pr-1 font-medium focus:outline-none disabled:opacity-100" value={scope} disabled={allowedIds.length === 1} onChange={(e) => setScope(e.target.value)}>
                {STORES.filter((s) => allowedIds.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
                {canSeeAll && <option value="all">All {STORES.length} stores</option>}
              </select>
            </label>
          </div>
        }
      />

      <Card className="grid grid-cols-2 gap-px overflow-hidden bg-slate-100 lg:grid-cols-4 [&>*]:bg-white">
        <Stat icon={Boxes} label="Total products" value={PRODUCTS.length} hint={`${CATEGORIES.length} categories`} />
        <Stat icon={Layers} tone="brand" label="Total inventory" value={`${num(kpi.units)} units`} hint={`${compactInr(kpi.value)} at selling price`} />
        <Stat icon={TriangleAlert} tone="amber" label="Low-stock items" value={lowCount + outCount} hint={`${outCount} out of stock`} />
        <Stat icon={PackageCheck} tone="teal" label="Pending reservations" value={pendingCount} hint={`${readyCount} ready to collect`} />
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <SectionTitle title="Sales and stock" sub="Units sold (including pickups) and restocked per day" action={
            <div className="text-right">
              <p className="text-lg font-semibold tabular-nums">{inr(weekRevenue)}</p>
              <p className="text-xs text-slate-500">{num(weekUnits)} units in 7 days</p>
            </div>
          } />
          <div className="mt-4">
            {analyticsState === "loading" ? <Skeleton className="h-56 w-full" /> : analyticsState === "error" ? (
              <div className="flex h-56 flex-col items-center justify-center gap-3 text-sm text-slate-500">
                Couldn't load analytics: {remote.error}
                <Button size="sm" variant="secondary" onClick={remote.retry}>Try again</Button>
              </div>
            ) : <MovementChart days={days} />}
          </div>
        </Card>

        <Card className="flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold">Restock recommendations</h2>
              <p className="text-sm text-slate-500">{suggestions.length ? "Based on the last 7 days of sales" : "Every item has enough cover"}</p>
            </div>
            {suggestions.length > 0 && <Button size="sm" variant="secondary" onClick={restockAll}><RefreshCw className="size-3.5" /> Apply all</Button>}
          </div>
          {analyticsState !== "ready" ? (
            <div className="space-y-3 p-5">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
          ) : suggestions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <CircleCheck className="size-6 text-teal-600" /> Nothing needs restocking.
            </div>
          ) : (
            <ul className="max-h-[20rem] flex-1 divide-y divide-slate-100 overflow-y-auto">
              {suggestions.map((s) => (
                <li key={`${s.storeId}-${s.product.id}`} className="flex items-center gap-3 px-5 py-2.5">
                  <ProductImage product={s.product} size="sm" className="size-9" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{s.product.name}</p>
                    <p className="truncate text-xs text-slate-500">
                      <span className={s.qty === 0 ? "font-medium text-rose-600" : "font-medium text-amber-700"}>{s.reason}</span>
                      {" "}· {s.qty} left · sells {s.perDay.toFixed(1)}/day{!single && ` · ${storeById(s.storeId).area}`}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => restockOne(s.storeId, s.product, s.suggested)} aria-label={`Restock ${s.product.name} by ${s.suggested}`} title="Covers about 7 days of sales">
                    <Plus className="size-3.5" />{s.suggested}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:px-5 lg:flex-row lg:items-center">
          <h2 className="text-base font-semibold lg:mr-2">Inventory</h2>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input id="inv-search" type="search" aria-label="Search inventory" className={cx(inputClass, "pl-9")} placeholder="Search name, SKU or brand" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select id="inv-category" aria-label="Filter by category" className={cx(inputBase, "h-10 flex-1 sm:w-48 sm:flex-none")} value={category} onChange={(e) => setCategory(e.target.value as CategoryId | "all")}>
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <Segmented label="Stock status" value={status} onChange={setStatus} options={[{ value: "all", label: `All ${rows.length}` }, { value: "low", label: `Low ${lowCount}` }, { value: "out", label: `Out ${outCount}` }]} />
          </div>
        </div>
        {!single && <p className="border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">Showing totals across all stores. Pick one store above to edit counts.</p>}

        {filtered.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Search} title="No items match" body="Try another search or clear the filters." action={<Button variant="secondary" onClick={() => { setQuery(""); setCategory("all"); setStatus("all"); }}>Clear filters</Button>} />
          </div>
        ) : (
          <>
            <div className="relative hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Product</th>
                    <th className="px-3 py-2.5 font-medium">Category</th>
                    <th className="px-3 py-2.5 text-right font-medium">Price</th>
                    <th className="px-3 py-2.5 font-medium">On hand</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 text-right font-medium">Value</th>
                    <th className="px-5 py-2.5 text-right font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map(({ p, onHand, storesOut, value, updated }) => (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-2.5">
                        <button className="flex items-center gap-3 text-left" onClick={() => setHistoryFor(p)}>
                          <ProductImage product={p} size="sm" className="size-9" />
                          <span className="min-w-0">
                            <span className="block font-medium text-slate-900 hover:text-brand-600">{p.name}</span>
                            {updated ? <FreshnessTag updatedAt={updated} /> : <span className="text-xs text-slate-500">{p.sku}</span>}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{categoryById(p.category).name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.price)}</td>
                      <td className="px-3 py-2.5">{single ? <QtyEditor storeId={scope} product={p} /> : <span className="font-semibold tabular-nums">{onHand}</span>}</td>
                      <td className="px-3 py-2.5">
                        {single ? <StockBadge qty={onHand} reorderLevel={p.reorderLevel} compact />
                          : storesOut > 0 ? <Pill tone={storesOut === STORES.length ? "rose" : "amber"}>Out at {storesOut} {storesOut === 1 ? "store" : "stores"}</Pill>
                          : <StockBadge qty={onHand} reorderLevel={p.reorderLevel * STORES.length} compact />}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{inr(value)}</td>
                      <td className="px-5 py-2.5">
                        <div className="flex justify-end gap-1">
                          {single && <Button variant="ghost" size="sm" onClick={() => restockOne(scope, p, 20)}><Plus className="size-3.5" />20</Button>}
                          <Button variant="ghost" size="sm" onClick={() => setHistoryFor(p)} aria-label={`History for ${p.name}`}><History className="size-4" /></Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-slate-100 sm:grid sm:grid-cols-2 sm:gap-px sm:divide-y-0 sm:bg-slate-100 lg:hidden [&>li]:bg-white">
              {filtered.map(({ p, onHand, value }) => (
                <li key={p.id} className="p-4">
                  <button className="flex w-full items-start gap-3 text-left" onClick={() => setHistoryFor(p)}>
                    <ProductImage product={p} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-slate-900">{p.name}</span>
                      <span className="block text-xs text-slate-500">{inr(p.price)} · value {inr(value)}</span>
                      <span className="mt-1.5 block"><StockBadge qty={onHand} reorderLevel={single ? p.reorderLevel : p.reorderLevel * STORES.length} compact /></span>
                    </span>
                    <ChevronRight className="size-4 text-slate-400" />
                  </button>
                  {single && (
                    <div className="mt-3 flex items-center justify-between gap-3">
                      <QtyEditor storeId={scope} product={p} />
                      <Button variant="secondary" size="sm" onClick={() => restockOne(scope, p, 20)}><Plus className="size-3.5" />20</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold">Recent orders</h2>
              <p className="text-sm text-slate-500">Pickup reservations and in-store orders</p>
            </div>
            <select id="order-filter" aria-label="Filter orders" className={cx(inputBase, "h-9")} value={orderFilter} onChange={(e) => setOrderFilter(e.target.value as OrderFilter)}>
              <option value="open">To prepare</option>
              <option value="all">All orders</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
              <option value="Expired">Expired</option>
            </select>
          </div>
          {orders.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No orders here. Reserve something in the shopper app and it appears here.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {orders.map((o) => {
                const total = o.items.reduce((n, l) => n + l.qty * l.price, 0);
                const open = o.status === "Reserved" || o.status === "Ready";
                return (
                  <li key={o.id} className={cx("flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center", o.mine && "bg-teal-50/40")}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-slate-900">{o.customer}</p>
                        <Pill tone={ORDER_TONE[o.status]}>{o.status}</Pill>
                        {o.mine && <span className="text-xs font-medium text-teal-700">From shopper app</span>}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-slate-600">{o.items.map((l) => `${l.qty}× ${productById(l.productId)?.name}`).join(", ")}</p>
                      <p className="text-xs text-slate-400">
                        {o.id} · {o.channel} · {timeAgo(o.createdAt)}{!single && ` · ${storeById(o.storeId).area}`} · <span className="tabular-nums">{inr(total)}</span>
                        {open && o.expiresAt && ` · hold ends ${clockTime(o.expiresAt)}`}
                      </p>
                    </div>
                    {open && (
                      <div className="flex justify-end gap-1.5">
                        {o.status === "Reserved" && <Button size="sm" variant="secondary" onClick={async () => { if (await setOrderStatus(o.id, "Ready")) toast({ tone: "success", title: `${o.id} ready for pickup` }); }}>Mark ready</Button>}
                        {o.status === "Ready" && <Button size="sm" variant="success" onClick={async () => { if (await setOrderStatus(o.id, "Completed")) toast({ tone: "success", title: `${o.id} collected` }); }}>Complete</Button>}
                        <Button size="sm" variant="ghost" onClick={async () => { if (await setOrderStatus(o.id, "Cancelled")) toast({ tone: "info", title: `${o.id} cancelled`, body: "Items returned to stock." }); }}>Cancel</Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <SectionTitle title="Current stockouts" sub="Empty shelves and the sales they're likely missing" />
            {!stockouts ? <Skeleton className="mt-4 h-24 w-full" /> : stockouts.stockouts.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No empty shelves right now.</p>
            ) : (
              <>
                <div className="mt-3 flex items-baseline gap-4">
                  <p><span className="text-2xl font-semibold tabular-nums text-rose-600">{stockouts.totals.slots}</span> <span className="text-sm text-slate-500">empty</span></p>
                  <p className="text-sm text-slate-600">≈ <strong className="tabular-nums">{inr(stockouts.totals.estimatedLostRevenue)}</strong> in missed sales</p>
                </div>
                <ul className="mt-3 space-y-2">
                  {stockouts.stockouts.slice(0, 4).map((x) => {
                    const p = productById(x.productId);
                    return p ? (
                      <li key={x.storeId + x.productId} className="flex items-center gap-3 text-sm">
                        <ProductImage product={p} size="sm" className="size-8" />
                        <span className="min-w-0 flex-1 truncate text-slate-800">{p.name}{!single && <span className="text-slate-400"> · {storeById(x.storeId).area}</span>}</span>
                        <span className="text-xs tabular-nums text-slate-500">{x.perDay > 0 ? `≈ ${inr(x.estimatedLostRevenue)}` : "no recent sales"}</span>
                      </li>
                    ) : null;
                  })}
                </ul>
                <p className="mt-3 text-xs text-slate-400">Estimated from each item's sales over the last week.</p>
              </>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle title="Top sellers" sub="Units sold this week" />
            <ol className="mt-3 space-y-2.5">
              {top.map((t, i) => (
                <li key={t.product.id}>
                  <button className="flex w-full items-center gap-3 text-left" onClick={() => setHistoryFor(t.product)}>
                    <span className="w-4 text-xs font-medium tabular-nums text-slate-400">{i + 1}</span>
                    <ProductImage product={t.product} size="sm" className="size-8" />
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{t.product.name}</span>
                    <span className="text-sm font-semibold tabular-nums">{t.units}</span>
                  </button>
                </li>
              ))}
            </ol>
          </Card>
          <Card className="p-5">
            <SectionTitle title="Shelf health" sub={`${kpi.ok + kpi.low + kpi.out} store × product slots`} />
            <div className="mt-4"><HealthDonut ok={kpi.ok} low={kpi.low} out={kpi.out} /></div>
          </Card>
          <Card className="p-5">
            <SectionTitle title="Inventory value by category" />
            <div className="mt-4"><HBars rows={byCategory.slice(0, 5)} format={compactInr} /></div>
          </Card>
          <Card>
            <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold">Latest stock changes</h2></div>
            <ul className="divide-y divide-slate-100">
              {movements.map((m) => {
                const p = productById(m.productId);
                const up = m.delta > 0;
                return (
                  <li key={m.id} className="flex items-center gap-3 px-5 py-2.5">
                    <span className={cx("grid size-7 shrink-0 place-items-center rounded-md", up ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-500")}>
                      {up ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-900">{p?.name}</p>
                      <p className="truncate text-xs text-slate-500">{MOVE_LABEL[m.type]}{!single ? ` · ${storeById(m.storeId).area}` : ""} · {Date.now() - Date.parse(m.at) < 86_400_000 ? clockTime(m.at) : timeAgo(m.at)}</p>
                    </div>
                    <span className={cx("text-sm font-semibold tabular-nums", up ? "text-teal-700" : "text-slate-600")}>{up ? "+" : ""}{m.delta}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>

      {historyFor && <ProductHistory product={historyFor} storeIds={storeIds} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}
