import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight, ArrowUpRight, Boxes, CircleCheck, IndianRupee, Minus, PackageCheck, Plus, RefreshCw, Search, Store as StoreIcon, TriangleAlert,
} from "lucide-react";
import { CATEGORIES, PRODUCTS, categoryById, productById } from "../data/products.ts";
import { STORES, storeById } from "../data/stores.ts";
import type { CategoryId, MovementType, Product } from "../data/types.ts";
import { stockStatus, useDemo } from "../state/DemoStore.tsx";
import { clockTime, compactInr, cx, inr, num, timeAgo } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { HBars, HealthDonut, MovementChart } from "../components/Charts.tsx";
import { Button, Card, EmptyState, Pill, ProductImage, Segmented, SectionTitle, Stat, StockBadge, inputBase, inputClass } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";

type Scope = "all" | string;
type StatusFilter = "all" | "low" | "out";
type OrderFilter = "open" | "all" | "Completed" | "Cancelled";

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
    <div className="inline-flex items-center rounded-md border border-slate-300 bg-white">
      <button className="grid size-8 place-items-center text-slate-500 hover:text-brand-700 disabled:text-slate-300" disabled={current <= 0} onClick={() => commit(current - 1)} aria-label={`Remove one ${product.name}`}>
        <Minus className="size-3.5" />
      </button>
      <input
        id={`qty-${storeId}-${product.id}`}
        inputMode="numeric"
        aria-label={`Quantity of ${product.name}`}
        className="h-8 w-11 border-x border-slate-200 bg-transparent text-center text-sm font-semibold tabular-nums focus:outline-none"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
        onBlur={() => commit(Number(draft || 0))}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <button className="grid size-8 place-items-center text-slate-500 hover:text-brand-700" onClick={() => commit(current + 1)} aria-label={`Add one ${product.name}`}>
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

const MOVE_LABEL: Record<MovementType, string> = {
  sale: "Sale", restock: "Restock", adjustment: "Count adjusted", reservation: "Reserved for pickup", release: "Pickup cancelled",
};

const ORDER_TONE = { Reserved: "brand", Ready: "green", Completed: "neutral", Cancelled: "rose" } as const;

export function Retailer() {
  const { data, qty, restock, setOrderStatus } = useDemo();
  const toast = useToast();
  const [scope, setScope] = useState<Scope>("s1");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("open");

  const stores = scope === "all" ? STORES : [storeById(scope)];
  const storeIds = new Set(stores.map((s) => s.id));
  const single = scope !== "all";

  const rows = useMemo(
    () =>
      PRODUCTS.map((p) => {
        const perStore = stores.map((s) => qty(s.id, p.id));
        const onHand = perStore.reduce((a, b) => a + b, 0);
        const storesOut = perStore.filter((q) => q === 0).length;
        const st = !single ? (onHand === 0 ? "out" : storesOut > 0 || onHand <= p.reorderLevel * stores.length ? "low" : "ok") : stockStatus(onHand, p.reorderLevel);
        return { p, onHand, storesOut, status: st as "ok" | "low" | "out", value: onHand * p.price };
      }),
    [data.inventory, scope],
  );

  // Every store × product slot at or below its reorder level, worst first.
  const alerts = useMemo(() => {
    const out: { storeId: string; p: Product; q: number }[] = [];
    for (const s of stores) for (const p of PRODUCTS) {
      const q = qty(s.id, p.id);
      if (q <= p.reorderLevel) out.push({ storeId: s.id, p, q });
    }
    return out.sort((a, b) => a.q / a.p.reorderLevel - b.q / b.p.reorderLevel);
  }, [data.inventory, scope]);

  const kpi = useMemo(() => {
    let units = 0, value = 0, ok = 0, low = 0, out = 0;
    for (const s of stores) for (const p of PRODUCTS) {
      const q = qty(s.id, p.id);
      units += q;
      value += q * p.price;
      const st = stockStatus(q, p.reorderLevel);
      if (st === "out") out++;
      else if (st === "low") low++;
      else ok++;
    }
    return { units, value, ok, low, out };
  }, [data.inventory, scope]);

  const pendingPickups = data.orders.filter((o) => storeIds.has(o.storeId) && (o.status === "Reserved" || o.status === "Ready"));

  const byCategory = useMemo(
    () => CATEGORIES.map((c) => ({ label: c.name, value: rows.filter((r) => r.p.category === c.id).reduce((n, r) => n + r.value, 0) })).sort((a, b) => b.value - a.value),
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
    (r) => (category === "all" || r.p.category === category) && (status === "all" || r.status === status) && (!q || `${r.p.name} ${r.p.sku} ${r.p.brand}`.toLowerCase().includes(q)),
  );
  const lowCount = rows.filter((r) => r.status === "low").length;
  const outCount = rows.filter((r) => r.status === "out").length;

  const restockOne = (storeId: string, p: Product, amount = p.reorderLevel * 3) => {
    restock(storeId, p.id, amount);
    toast({ tone: "success", title: `Restocked ${p.name}`, body: `+${amount} units at ${storeById(storeId).name}` });
  };

  const restockAll = () => {
    for (const a of alerts) restock(a.storeId, a.p.id, a.p.reorderLevel * 3);
    toast(alerts.length ? { tone: "success", title: `Restocked ${alerts.length} items`, body: "Shoppers now see the new counts." } : { tone: "info", title: "Nothing to restock" });
  };

  const orders = data.orders
    .filter((o) => storeIds.has(o.storeId))
    .filter((o) => (orderFilter === "all" ? true : orderFilter === "open" ? o.status === "Reserved" || o.status === "Ready" : o.status === orderFilter))
    .slice(0, 8);
  const movements = data.movements.filter((m) => storeIds.has(m.storeId)).slice(0, 6);

  const orderActions = (o: (typeof orders)[number]) => (
    <div className="flex justify-end gap-1.5">
      {o.status === "Reserved" && <Button size="sm" variant="secondary" onClick={() => { setOrderStatus(o.id, "Ready"); toast({ tone: "success", title: `${o.id} ready for pickup` }); }}>Mark ready</Button>}
      {o.status === "Ready" && <Button size="sm" variant="success" onClick={() => { setOrderStatus(o.id, "Completed"); toast({ tone: "success", title: `${o.id} collected` }); }}>Complete</Button>}
      {(o.status === "Reserved" || o.status === "Ready") && (
        <Button size="sm" variant="ghost" onClick={() => { setOrderStatus(o.id, "Cancelled"); toast({ tone: "info", title: `${o.id} cancelled`, body: "Items returned to stock." }); }}>Cancel</Button>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Retailer"
        title="Inventory"
        sub="Every change here shows up in the shopper app immediately."
        action={
          <label className={cx(inputBase, "inline-flex h-10 items-center gap-2")}>
            <StoreIcon className="size-4 shrink-0 text-brand-600" />
            <select id="retailer-store" aria-label="Store" className="bg-transparent pr-1 font-medium focus:outline-none" value={scope} onChange={(e) => setScope(e.target.value)}>
              {STORES.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
              <option value="all">All 5 stores</option>
            </select>
          </label>
        }
      />

      <Card className="grid grid-cols-2 gap-px overflow-hidden bg-slate-100 lg:grid-cols-4 [&>*]:bg-white">
        <Stat icon={Boxes} label="Total products" value={PRODUCTS.length} hint={`${num(kpi.units)} units on hand`} />
        <Stat icon={IndianRupee} tone="brand" label="Inventory value" value={compactInr(kpi.value)} hint="At selling price" />
        <Stat icon={TriangleAlert} tone="amber" label="Low-stock products" value={lowCount + outCount} hint={`${outCount} out of stock`} />
        <Stat icon={PackageCheck} tone="teal" label="Pending pickups" value={pendingPickups.length} hint={pendingPickups.filter((o) => o.status === "Ready").length + " ready to collect"} />
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <SectionTitle title="Stock movement" sub="Units sold and restocked, last 7 days" />
          <div className="mt-4"><MovementChart days={days} /></div>
        </Card>

        <Card className="flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-base font-bold">Restock alerts</h2>
              <p className="text-sm text-slate-500">{alerts.length ? `${alerts.length} at or below reorder level` : "Everything is above reorder level"}</p>
            </div>
            {alerts.length > 0 && <Button size="sm" variant="secondary" onClick={restockAll}><RefreshCw className="size-3.5" /> Restock all</Button>}
          </div>
          {alerts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <CircleCheck className="size-6 text-teal-600" /> No items need restocking.
            </div>
          ) : (
            <ul className="max-h-[19rem] flex-1 divide-y divide-slate-100 overflow-y-auto">
              {alerts.map((a) => (
                <li key={`${a.storeId}-${a.p.id}`} className="flex items-center gap-3 px-5 py-2.5">
                  <ProductImage product={a.p} size="sm" className="size-9" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{a.p.name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {a.q === 0 ? <span className="font-medium text-rose-600">Out of stock</span> : <span className="font-medium text-amber-700">{a.q} left</span>}
                      {" "}· reorder at {a.p.reorderLevel}{!single && ` · ${storeById(a.storeId).area}`}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => restockOne(a.storeId, a.p)} aria-label={`Restock ${a.p.name}`}>
                    <Plus className="size-3.5" />{a.p.reorderLevel * 3}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:px-5 lg:flex-row lg:items-center">
          <h2 className="text-base font-bold lg:mr-2">Inventory</h2>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input id="inv-search" type="search" aria-label="Search inventory" className={cx(inputClass, "pl-9")} placeholder="Search name, SKU or brand" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select id="inv-category" aria-label="Filter by category" className={cx(inputBase, "h-10 flex-1 sm:w-48 sm:flex-none")} value={category} onChange={(e) => setCategory(e.target.value as CategoryId | "all")}>
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <Segmented
              label="Stock status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: `All ${rows.length}` },
                { value: "low", label: `Low ${lowCount}` },
                { value: "out", label: `Out ${outCount}` },
              ]}
            />
          </div>
        </div>
        {!single && <p className="border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">Showing totals across all stores. Pick one store above to edit counts.</p>}

        {filtered.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Search} title="No items match" body="Try another search or clear the filters." action={<Button variant="secondary" onClick={() => { setQuery(""); setCategory("all"); setStatus("all"); }}>Clear filters</Button>} />
          </div>
        ) : (
          <>
            {/* Desktop and tablet: table */}
            <div className="relative hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Product</th>
                    <th className="px-3 py-2.5 font-medium">Category</th>
                    <th className="px-3 py-2.5 text-right font-medium">Price</th>
                    <th className="px-3 py-2.5 font-medium">On hand</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 text-right font-medium">Value</th>
                    <th className="px-5 py-2.5 text-right font-medium"><span className="sr-only">Action</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map(({ p, onHand, storesOut, value }) => (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-3">
                          <ProductImage product={p} size="sm" className="size-9" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{p.name}</p>
                            <p className="text-xs text-slate-500">{p.sku} · {p.unit}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{categoryById(p.category).name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.price)}</td>
                      <td className="px-3 py-2.5">
                        {single ? <QtyEditor storeId={scope} product={p} /> : <span className="font-semibold tabular-nums">{onHand}</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        {single ? (
                          <StockBadge qty={onHand} reorderLevel={p.reorderLevel} compact />
                        ) : storesOut > 0 ? (
                          <Pill tone={storesOut === STORES.length ? "rose" : "amber"}>Out at {storesOut} {storesOut === 1 ? "store" : "stores"}</Pill>
                        ) : (
                          <StockBadge qty={onHand} reorderLevel={p.reorderLevel * STORES.length} compact />
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{inr(value)}</td>
                      <td className="px-5 py-2.5 text-right">
                        {single ? (
                          <Button variant="ghost" size="sm" onClick={() => restockOne(scope, p, 20)}><Plus className="size-3.5" />20</Button>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => { setScope(STORES.find((s) => qty(s.id, p.id) === 0)?.id ?? "s1"); setQuery(p.name); }}>Manage</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phone: one row per product, controls stay full size */}
            <ul className="divide-y divide-slate-100 sm:grid sm:grid-cols-2 sm:divide-y-0 sm:gap-px sm:bg-slate-100 lg:hidden [&>li]:bg-white">
              {filtered.map(({ p, onHand, value }) => (
                <li key={p.id} className="p-4">
                  <div className="flex items-start gap-3">
                    <ProductImage product={p} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">{p.name}</p>
                      <p className="text-xs text-slate-500">{p.sku} · {inr(p.price)} · value {inr(value)}</p>
                      <div className="mt-1.5"><StockBadge qty={onHand} reorderLevel={single ? p.reorderLevel : p.reorderLevel * STORES.length} compact /></div>
                    </div>
                  </div>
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
              <h2 className="text-base font-bold">Recent orders</h2>
              <p className="text-sm text-slate-500">Pickup reservations and in-store orders</p>
            </div>
            <select id="order-filter" aria-label="Filter orders" className={cx(inputBase, "h-9")} value={orderFilter} onChange={(e) => setOrderFilter(e.target.value as OrderFilter)}>
              <option value="open">To prepare</option>
              <option value="all">All orders</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>
          {orders.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No orders here. Reserve something in the shopper app and it appears here.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {orders.map((o) => {
                const total = o.items.reduce((n, l) => n + l.qty * l.price, 0);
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
                        {o.id} · {o.channel}{o.pickupSlot ? ` · ${o.pickupSlot}` : ""} · {timeAgo(o.createdAt)}{!single && ` · ${storeById(o.storeId).area}`} · <span className="tabular-nums">{inr(total)}</span>
                      </p>
                    </div>
                    {orderActions(o)}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <SectionTitle title="Shelf health" sub={`${kpi.ok + kpi.low + kpi.out} store × product slots`} />
            <div className="mt-4"><HealthDonut ok={kpi.ok} low={kpi.low} out={kpi.out} /></div>
          </Card>
          <Card className="p-5">
            <SectionTitle title="Value by category" />
            <div className="mt-4"><HBars rows={byCategory.slice(0, 5)} format={compactInr} /></div>
          </Card>
          <Card>
            <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-bold">Latest stock changes</h2></div>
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
    </div>
  );
}
