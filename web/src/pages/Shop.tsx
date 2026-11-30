import { useEffect, useMemo, useState } from "react";
import { MapPin, PackageSearch, Search, X } from "lucide-react";
import { CATEGORIES, PRODUCTS } from "../data/products.ts";
import { LOCALITIES } from "../data/stores.ts";
import type { CategoryId } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { nearestInStock } from "../lib/availability.ts";
import { cx } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { ProductCard } from "../components/ProductCard.tsx";
import { Button, EmptyState, Skeleton, inputBase } from "../components/ui.tsx";

type Sort = "nearest" | "price-asc" | "price-desc" | "name";

export function LocalityPicker() {
  const { locality, setLocality } = useDemo();
  return (
    <label className="inline-flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 text-sm ring-1 ring-inset ring-neutral-200">
      <MapPin className="size-4 text-violet-600" />
      <span className="text-neutral-500">Near</span>
      <select
        id="locality"
        className="bg-transparent pr-1 font-semibold text-neutral-900 focus:outline-none"
        value={locality.id}
        onChange={(e) => setLocality(e.target.value)}
      >
        {LOCALITIES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
}

export function Shop() {
  const { data, locality } = useDemo();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("nearest");
  const [loading, setLoading] = useState(true);

  // A short loading state while results "refresh", like a real search would.
  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => setLoading(false), query ? 280 : 350);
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
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <PageHeader eyebrow="Shopper" title="Find it nearby" sub="Live stock from 5 Gurgaon stores. Reserve now and pick it up on your way." action={<LocalityPicker />} />

      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" />
          <input
            id="shop-search"
            type="search"
            className={cx(inputBase, "h-11 w-full pl-9 pr-9")}
            placeholder="Search milk, atta, sunscreen…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search products"
          />
          {query && (
            <button className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-neutral-400 hover:text-neutral-700" onClick={() => setQuery("")} aria-label="Clear search">
              <X className="size-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-neutral-700">
            <input id="in-stock-only" type="checkbox" className="size-4 rounded accent-violet-600" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
            In stock nearby
          </label>
          <select id="shop-sort" aria-label="Sort products" className={cx(inputBase, "h-11 pr-8")} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="nearest">Sort: nearest in stock</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="tablist" aria-label="Categories">
        {[{ id: "all" as const, name: "All products" }, ...CATEGORIES].map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={category === c.id}
            onClick={() => setCategory(c.id)}
            className={cx(
              "h-9 shrink-0 rounded-full px-4 text-sm font-medium transition-colors",
              category === c.id ? "bg-neutral-900 text-white" : "bg-white text-neutral-700 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-50",
            )}
          >
            {c.name}
          </button>
        ))}
      </div>

      <p className="mt-5 text-sm text-neutral-500" aria-live="polite">
        {loading ? "Checking stores…" : `${results.length} ${results.length === 1 ? "product" : "products"} near ${locality.name}`}
      </p>

      <div className="mt-3">
        {loading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="rounded-2xl border border-neutral-200/80 bg-white p-3">
                <Skeleton className="aspect-[4/3] w-full rounded-xl" />
                <Skeleton className="mt-3 h-3 w-1/3" />
                <Skeleton className="mt-2 h-4 w-3/4" />
                <Skeleton className="mt-3 h-5 w-1/3" />
                <Skeleton className="mt-4 h-5 w-1/2" />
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
            {results.map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
        )}
      </div>
    </div>
  );
}
