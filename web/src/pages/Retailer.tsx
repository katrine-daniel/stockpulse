import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight, ArrowUpRight, Boxes, IndianRupee, Minus, PackageX, Plus, RefreshCw, Search, SlidersHorizontal, Store as StoreIcon, TriangleAlert,
} from "lucide-react";
import { CATEGORIES, PRODUCTS, categoryById, productById } from "../data/products.ts";
import { STORES, storeById } from "../data/stores.ts";
import type { CategoryId, MovementType, OrderStatus, Product } from "../data/types.ts";
import { stockStatus, useDemo } from "../state/DemoStore.tsx";
import { clockTime, compactInr, cx, inr, num, timeAgo } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { HBars, HealthDonut, MovementChart } from "../components/Charts.tsx";
import { Button, Card, EmptyState, Pill, ProductImage, SectionTitle, Stat, StockBadge, inputBase, inputClass } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";

type Scope = "all" | string;
type StatusFilter = "all" | "low" | "out";

function QtyEditor({ storeId, product }: { storeId: string; product: Product }) {
  const { qty, setStock } = useDemo();
  const current = qty(storeId, product.id);
  const [draft, setDraft] = useState(String(current));
  useEffect(() => setDraft(String(current)), [current]);

  const commit = (value: number) => {
    const v = Math.max(0, Math.min(9999, Math.round(value)));
    if (Number.isFinite(v) && v !== current) setStock(storeId, product.id, v);
    else setDraft(String(current));
  };

  return (
    <div className="inline-flex items-center rounded-lg ring-1 ring-inset ring-neutral-200">
      <button className="grid size-8 place-items-center text-neutral-500 hover:text-violet-700 disabled:text-neutral-300" disabled={current <= 0} onClick={() => commit(current - 1)} aria-label={`Remove one ${product.name}`}>
        <Minus className="size-3.5" />
      </button>
      <input
        id={`qty-${storeId}-${product.id}`}
        inputMode="numeric"
        aria-label={`Quantity of ${product.name}`}
        className="h-8 w-12 bg-transparent text-center text-sm font-semibold tabular-nums focus:outline-none"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
        onBlur={() => commit(Number(draft || 0))}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <button className="grid size-8 place-items-center text-neutral-500 hover:text-violet-700" onClick={() => commit(current + 1)} aria-label={`Add one ${product.name}`}>
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

const MOVE_LABEL: Record<MovementType, string> = {
  sale: "Sale", restock: "Restock", adjustment: "Count adjusted", reservation: "Reserved", release: "Released",
};

const ORDER_TONE = { Reserved: "violet", Ready: "green", Completed: "neutral", Cancelled: "rose" } as const;

export function Retailer() {
  const { data, qty, restock, setOrderStatus } = useDemo();
  const toast = useToast();
  const [scope, setScope] = useState<Scope>("s1");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [orderFilter, setOrderFilter] = useState<OrderStatus | "all" | "open">("open");

  const stores = scope === "all" ? STORES : [storeById(scope)];
  const storeIds = new Set(stores.map((s) => s.id));

  const rows = useMemo(
    () =>
      PRODUCTS.map((p) => {
        const perStore = stores.map((s) => qty(s.id, p.id));
        const onHand = perStore.reduce((a, b) => a + b, 0);
        const storesOut = perStore.filter((q) => q === 0).length;
        const st = scope === "all" ? (onHand === 0 ? "out" : storesOut > 0 || onHand <= p.reorderLevel * stores.length ? "low" : "ok") : stockStatus(onHand, p.reorderLevel);
        return { p, onHand, storesOut, status: st as "ok" | "low" | "out", value: onHand * p.price };
      }),
    [data.inventory, scope],
  );

  const kpi = useMemo(() => {
    let units = 0, value = 0, low = 0, out = 0, ok = 0;
    for (const s of stores) for (const p of PRODUCTS) {
      const q = qty(s.id, p.id);
      units += q;
      value += q * p.price;
      const st = stockStatus(q, p.reorderLevel);
      if (st === "out") out++;
      else if (st === "low") low++;
      else ok++;
    }
    return { units, value, low, out, ok };
  }, [data.inventory, scope]);

  const byCategory = useMemo(
    () =>
      CATEGORIES.map((c) => ({ label: c.name, value: rows.filter((r) => r.p.category === c.id).reduce((n, r) => n + r.value, 0) })).sort((a, b) => b.value - a.value),
    [rows],
  );

  const days = useMemo(() => {
    const out: { label: string; sold: number; restocked: number }[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let d = 6; d >= 0; d--) {
      const start = today.getTime() - d * 86_400_000;
      const end = start + 86_400_000;
      let sold = 0, restocked = 0;
      for (const m of data.movements) {
        const t = Date.parse(m.at);
        if (t < start || t >= end || !storeIds.has(m.storeId)) continue;
        if (m.type === "sale" || m.type === "reservation") sold += -m.delta;
        if (m.type === "restock") restocked += m.delta;
      }
      out.push({ label: d === 0 ? "Today" : new Date(start).toLocaleDateString("en-IN", { weekday: "short" }), sold, restocked });
    }
    return out;
  }, [data.movements, scope]);

  const q = query.trim().toLowerCase();
  const filtered = rows.filter(
    (r) =>
      (category === "all" || r.p.category === category) &&
      (status === "all" || r.status === status) &&
      (!q || `${r.p.name} ${r.p.sku} ${r.p.brand}`.toLowerCase().includes(q)),
  );

  const lowCount = rows.filter((r) => r.status === "low").length;
  const outCount = rows.filter((r) => r.status === "out").length;

  const restockAllLow = () => {
    let n = 0;
    for (const s of stores) for (const p of PRODUCTS) {
      if (stockStatus(qty(s.id, p.id), p.reorderLevel) !== "ok") {
        restock(s.id, p.id, p.reorderLevel * 3);
        n++;
      }
    }
    toast(n ? { tone: "success", title: `Restocked ${n} low items`, body: "Shoppers now see the new counts." } : { tone: "info", title: "Nothing to restock", body: "Every item is above its reorder level." });
  };

  const orders = data.orders
    .filter((o) => storeIds.has(o.storeId))
    .filter((o) => (orderFilter === "all" ? true : orderFilter === "open" ? o.status === "Reserved" || o.status === "Ready" : o.status === orderFilter));
  const movements = data.movements.filter((m) => storeIds.has(m.storeId)).slice(0, 14);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Retailer"
        title="Inventory dashboard"
        sub="Every change here is live in the shopper app right away."
        action={
          <label className="inline-flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 text-sm ring-1 ring-inset ring-neutral-200">
            <StoreIcon className="size-4 text-violet-600" />
            <select id="retailer-store" aria-label="Store" className="bg-transparent pr-1 font-semibold text-neutral-900 focus:outline-none" value={scope} onChange={(e) => setScope(e.target.value)}>
              {STORES.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
              <option value="all">All 5 stores</option>
            </select>
          </label>
        }
      />

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat icon={Boxes} label="Products" value={PRODUCTS.length} hint={`${CATEGORIES.length} categories`} />
        <Stat icon={SlidersHorizontal} label="Units on hand" value={num(kpi.units)} hint={scope === "all" ? "Across 5 stores" : storeById(scope).area} />
        <Stat icon={IndianRupee} tone="violet" label="Inventory value" value={compactInr(kpi.value)} hint="At selling price" />
        <Stat icon={TriangleAlert} tone="amber" label="Low stock" value={lowCount} hint="At or below reorder level" />
        <Stat icon={PackageX} tone="rose" label="Out of stock" value={outCount} hint={outCount ? "Shoppers see these as unavailable" : "Nothing missing"} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <SectionTitle title="Stock movement" sub="Units sold and restocked, last 7 days" />
          <div className="mt-4"><MovementChart days={days} /></div>
        </Card>
        <div className="grid gap-4">
          <Card className="p-5">
            <SectionTitle title="Shelf health" sub={`${kpi.ok + kpi.low + kpi.out} store × product slots`} />
            <div className="mt-4"><HealthDonut ok={kpi.ok} low={kpi.low} out={kpi.out} /></div>
          </Card>
          <Card className="p-5">
            <SectionTitle title="Value by category" />
            <div className="mt-4"><HBars rows={byCategory.slice(0, 4)} format={compactInr} /></div>
          </Card>
        </div>
      </div>

      <Card className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 p-5">
          <SectionTitle title="Inventory" sub={scope === "all" ? "Totals across all stores. Pick a single store to edit counts." : "Edit a count directly, or restock in one tap."} />
          <Button variant="secondary" size="sm" onClick={restockAllLow}>
            <RefreshCw className="size-3.5" /> Restock all low items
          </Button>
        </div>
        <div className="flex flex-col gap-3 border-b border-neutral-100 p-4 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" />
            <input id="inv-search" type="search" aria-label="Search inventory" className={cx(inputClass, "pl-9")} placeholder="Search name, SKU or brand" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <select id="inv-category" aria-label="Filter by category" className={cx(inputBase, "h-10 w-full md:w-52")} value={category} onChange={(e) => setCategory(e.target.value as CategoryId | "all")}>
            <option value="all">All categories</option>
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="inline-flex rounded-xl bg-neutral-100 p-1" role="tablist" aria-label="Stock status">
            {([["all", `All ${rows.length}`], ["low", `Low ${lowCount}`], ["out", `Out ${outCount}`]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={status === k} onClick={() => setStatus(k)}
                className={cx("h-8 rounded-lg px-3 text-[13px] font-medium", status === k ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500 hover:text-neutral-800")}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Search} title="No items match" body="Try another search or clear the filters." action={<Button variant="secondary" onClick={() => { setQuery(""); setCategory("all"); setStatus("all"); }}>Clear filters</Button>} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-neutral-100 text-left text-xs font-medium uppercase tracking-wide text-neutral-500">
                  <th className="px-5 py-3 font-medium">Product</th>
                  <th className="px-3 py-3 font-medium">Category</th>
                  <th className="px-3 py-3 text-right font-medium">Price</th>
                  <th className="px-3 py-3 font-medium">On hand</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Value</th>
                  <th className="px-5 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filtered.map(({ p, onHand, storesOut, value }) => (
                  <tr key={p.id} className="hover:bg-neutral-50/70">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <ProductImage product={p} size="sm" />
                        <div className="min-w-0">
                          <p className="font-medium text-neutral-900">{p.name}</p>
                          <p className="text-xs text-neutral-500">{p.sku} · {p.unit}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-neutral-600">{categoryById(p.category).name}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{inr(p.price)}</td>
                    <td className="px-3 py-3">
                      {scope === "all" ? (
                        <div>
                          <span className="font-semibold tabular-nums">{onHand}</span>
                          <div className="mt-1 flex gap-1" aria-label="Stock per store">
                            {STORES.map((s) => {
                              const sq = qty(s.id, p.id);
                              return <span key={s.id} title={`${s.name}: ${sq}`} className={cx("h-1.5 w-4 rounded-full", sq === 0 ? "bg-rose-400" : sq <= p.reorderLevel ? "bg-amber-400" : "bg-emerald-400")} />;
                            })}
                          </div>
                        </div>
                      ) : (
                        <QtyEditor storeId={scope} product={p} />
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {scope === "all" ? (
                        storesOut > 0 ? <Pill tone={storesOut === STORES.length ? "rose" : "amber"}>Out at {storesOut} {storesOut === 1 ? "store" : "stores"}</Pill> : <StockBadge qty={onHand} reorderLevel={p.reorderLevel * STORES.length} />
                      ) : (
                        <StockBadge qty={onHand} reorderLevel={p.reorderLevel} />
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-neutral-700">{inr(value)}</td>
                    <td className="px-5 py-3 text-right">
                      {scope === "all" ? (
                        <Button variant="ghost" size="sm" onClick={() => { setScope(STORES.find((s) => qty(s.id, p.id) === 0)?.id ?? "s1"); setQuery(p.name); }}>
                          Manage
                        </Button>
                      ) : (
                        <Button variant="secondary" size="sm" onClick={() => { restock(scope, p.id, 20); toast({ tone: "success", title: `Restocked ${p.name}`, body: `+20 units at ${storeById(scope).name}` }); }}>
                          <Plus className="size-3.5" /> 20
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 p-5">
            <SectionTitle title="Orders" sub="Pickups and in-store orders, newest first" />
            <select id="order-filter" aria-label="Filter orders" className={cx(inputBase, "h-9")} value={orderFilter} onChange={(e) => setOrderFilter(e.target.value as typeof orderFilter)}>
              <option value="open">Open (to prepare)</option>
              <option value="all">All orders</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>
          {orders.length === 0 ? (
            <p className="p-8 text-center text-sm text-neutral-500">No orders here. Reserve something in the shopper app and it will appear.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm">
                <tbody className="divide-y divide-neutral-100">
                  {orders.map((o) => {
                    const total = o.items.reduce((n, l) => n + l.qty * l.price, 0);
                    return (
                      <tr key={o.id} className={cx(o.mine && "bg-violet-50/40")}>
                        <td className="min-w-48 px-5 py-3">
                          <p className="font-medium text-neutral-900">{o.customer}{o.mine && <span className="ml-2 text-xs font-semibold text-violet-700">from shopper app</span>}</p>
                          <p className="text-xs text-neutral-500">{o.id} · {o.channel} · {timeAgo(o.createdAt)}</p>
                        </td>
                        <td className="px-3 py-3 text-neutral-600">
                          <p className="max-w-56 truncate">{o.items.map((l) => `${l.qty}× ${productById(l.productId)?.name}`).join(", ")}</p>
                          {scope === "all" && <p className="text-xs text-neutral-400">{storeById(o.storeId).name}</p>}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{inr(total)}</td>
                        <td className="px-3 py-3"><Pill tone={ORDER_TONE[o.status]}>{o.status}</Pill></td>
                        <td className="min-w-48 px-5 py-3">
                          <div className="flex justify-end gap-1.5">
                            {o.status === "Reserved" && <Button size="sm" variant="secondary" onClick={() => { setOrderStatus(o.id, "Ready"); toast({ tone: "success", title: `${o.id} ready for pickup` }); }}>Mark ready</Button>}
                            {o.status === "Ready" && <Button size="sm" onClick={() => { setOrderStatus(o.id, "Completed"); toast({ tone: "success", title: `${o.id} collected` }); }}>Complete</Button>}
                            {(o.status === "Reserved" || o.status === "Ready") && (
                              <Button size="sm" variant="ghost" onClick={() => { setOrderStatus(o.id, "Cancelled"); toast({ tone: "info", title: `${o.id} cancelled`, body: "Items returned to stock." }); }}>Cancel</Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <div className="border-b border-neutral-100 p-5"><SectionTitle title="Movement history" sub="Latest stock changes" /></div>
          <ul className="divide-y divide-neutral-100">
            {movements.map((m) => {
              const p = productById(m.productId);
              const up = m.delta > 0;
              return (
                <li key={m.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className={cx("grid size-7 shrink-0 place-items-center rounded-full", up ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600")}>
                    {up ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-neutral-900">{p?.name}</p>
                    <p className="truncate text-xs text-neutral-500">{MOVE_LABEL[m.type]}{scope === "all" ? ` · ${storeById(m.storeId).area}` : ""} · {Date.now() - Date.parse(m.at) < 86_400_000 ? clockTime(m.at) : timeAgo(m.at)}</p>
                  </div>
                  <span className={cx("text-sm font-semibold tabular-nums", up ? "text-emerald-700" : "text-rose-700")}>{up ? "+" : ""}{m.delta}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}
