import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Clock, MapPin, PackageSearch, Search, ShieldCheck, Store as StoreIcon, X } from "lucide-react";
import { CATEGORIES, PRODUCTS } from "../data/products.ts";
import { LOCALITIES, STORES } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { CategoryId } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { nearestInStock } from "../lib/availability.ts";
import { cx, distanceKm, km } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { ProductCard } from "../components/ProductCard.tsx";
import { Button, EmptyState, Skeleton, inputBase } from "../components/ui.tsx";

type Sort = "nearest" | "price-asc" | "price-desc" | "name";

/** Compact locality picker, reused on the product page. */
export function LocalityPicker({ bare }: { bare?: boolean }) {
  const { locality, setLocality } = useDemo();
  return (
    <label className={cx("inline-flex items-center gap-1.5 text-sm", !bare && "h-10 rounded-lg border border-slate-300 bg-white px-3")}>
      <MapPin className="size-4 shrink-0 text-brand-600" />
      <span className="sr-only">Your area in Gurgaon</span>
      <select
        id={bare ? "locality-search" : "locality"}
        className="bg-transparent pr-1 font-medium text-slate-900 focus:outline-none"
        value={locality.id}
        onChange={(e) => setLocality(e.target.value)}
      >
        {LOCALITIES.map((l) => <option key={l.id} value={l.id}>{l.name}, Gurgaon</option>)}
      </select>
    </label>
  );
}

function NearbyStores() {
  const { data, locality } = useDemo();
  const rows = STORES.map((s) => {
    const inStock = PRODUCTS.filter((p) => (data.inventory[invKey(s.id, p.id)] ?? 0) > 0).length;
    return { s, d: distanceKm(locality, s), inStock };
  }).sort((a, b) => a.d - b.d);

  return (
    <aside className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-bold">Stores near {locality.name}</h2>
        <p className="text-xs text-slate-500">Share of the catalogue on the shelf right now</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {rows.map(({ s, d, inStock }) => {
          const pct = Math.round((inStock / PRODUCTS.length) * 100);
          return (
            <li key={s.id} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-sm font-medium text-slate-900">{s.name}</p>
                <span className="shrink-0 text-xs tabular-nums text-slate-500">{km(d)}</span>
              </div>
              <p className="text-xs text-slate-500">{s.area} · {s.hours}</p>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                  <div className={cx("h-1.5 rounded-full", pct >= 85 ? "bg-teal-500" : pct >= 70 ? "bg-amber-400" : "bg-rose-400")} style={{ width: `${pct}%` }} />
                </div>
                <span className="w-9 text-right text-xs font-medium tabular-nums text-slate-700">{pct}%</span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-start gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-teal-600" />
        Counts update the moment a store sells, restocks or holds an item.
      </div>
    </aside>
  );
}

export function Shop() {
  const { data, locality } = useDemo();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("nearest");
  const [loading, setLoading] = useState(true);

  // Short loading state while results refresh, like a real search would.
  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => setLoading(false), query ? 250 : 300);
    return () => clearTimeout(t);
  }, [query, category, inStockOnly, sort, locality.id]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = PRODUCTS.filter((p) => category === "all" || p.category === category)
      .filter((p) => !q || `${p.name} ${p.brand} ${p.category} ${p.description}`.toLowerCase().includes(q))
      .map((p) => ({ p, near: nearestInStock(p.id, data, locality) }))
      .filter((r) => !inStockOnly || r.near);
    rows.sort((a, b) => {
      if (sort === "price-asc") return a.p.price - b.p.price;
      if (sort === "price-desc") return b.p.price - a.p.price;
      if (sort === "name") return a.p.name.localeCompare(b.p.name);
      return (a.near?.distance ?? 99) - (b.near?.distance ?? 99);
    });
    return rows.map((r) => r.p);
  }, [query, category, inStockOnly, sort, data, locality]);

  const clear = () => {
    setQuery("");
    setCategory("all");
    setInStockOnly(false);
  };

  return (
    <>
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 pb-5 pt-8 sm:px-6 sm:pt-10">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold sm:text-3xl">Check the shelf before you leave home</h1>
              <p className="mt-1.5 text-[15px] text-slate-500">Live stock at 5 stores across Gurgaon. Reserve it and pick it up on your way.</p>
            </div>
            <a href={href("about")} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-900">
              How StockPulse works <ArrowRight className="size-4" />
            </a>
          </div>

          <div className="mt-6 flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-600/15 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
              <input
                id="shop-search"
                type="search"
                className="h-13 w-full bg-transparent pl-12 pr-10 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                placeholder="Search milk, atta, sunscreen, croissants…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search products"
              />
              {query && (
                <button className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700" onClick={() => setQuery("")} aria-label="Clear search">
                  <X className="size-4" />
                </button>
              )}
            </div>
            <div className="flex h-12 items-center border-t border-slate-200 px-4 sm:h-13 sm:border-l sm:border-t-0">
              <LocalityPicker bare />
            </div>
          </div>

          <div className="-mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="tablist" aria-label="Categories">
            {[{ id: "all" as const, name: "All" }, ...CATEGORIES].map((c) => (
              <button
                key={c.id}
                role="tab"
                aria-selected={category === c.id}
                onClick={() => setCategory(c.id)}
                className={cx(
                  "h-9 shrink-0 rounded-md border px-3 text-sm font-medium transition-colors",
                  category === c.id ? "border-brand-800 bg-brand-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900",
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600" aria-live="polite">
              {loading ? "Checking stores…" : (
                <><span className="font-semibold text-slate-900">{results.length}</span> {results.length === 1 ? "product" : "products"} near {locality.name}</>
              )}
            </p>
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input id="in-stock-only" type="checkbox" className="size-4 rounded accent-brand-700" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
                In stock only
              </label>
              <select id="shop-sort" aria-label="Sort products" className={cx(inputBase, "h-9 pr-8")} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="nearest">Nearest in stock</option>
                <option value="price-asc">Price: low to high</option>
                <option value="price-desc">Price: high to low</option>
                <option value="name">Name A–Z</option>
              </select>
            </div>
          </div>

          <div className="mt-4">
            {loading ? (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-4">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <Skeleton className="aspect-[3/2] w-full rounded-none" />
                    <div className="p-4">
                      <Skeleton className="h-3 w-1/3" />
                      <Skeleton className="mt-2 h-4 w-3/4" />
                      <Skeleton className="mt-3 h-4 w-1/4" />
                      <Skeleton className="mt-5 h-5 w-1/2" />
                      <Skeleton className="mt-4 h-8 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : results.length === 0 ? (
              <EmptyState
                icon={PackageSearch}
                title="No products match"
                body={query ? `Nothing found for "${query}". Try a different word or clear the filters.` : "No products match these filters."}
                action={<Button variant="secondary" onClick={clear}>Clear filters</Button>}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-4">
                {results.map((p) => <ProductCard key={p.id} product={p} />)}
              </div>
            )}
          </div>
        </div>

        <div className="hidden min-w-0 space-y-4 xl:block">
          <NearbyStores />
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><StoreIcon className="size-4 text-brand-600" /> Run a store?</p>
            <p className="mt-1 text-xs text-slate-500">See the same data from the other side: stock, restocks and pickup orders.</p>
            <a href={href("retailer")} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-900">
              Open retailer dashboard <ArrowRight className="size-4" />
            </a>
          </div>
          <p className="flex items-center gap-1.5 px-1 text-xs text-slate-400"><Clock className="size-3.5" /> Demo data resets with the Reset button.</p>
        </div>
      </div>
    </>
  );
}
