import { useMemo, useState } from "react";
import { ArrowRight, MapPin, PackageSearch, ShieldCheck } from "lucide-react";
import { CATEGORIES, PRODUCTS, productById } from "../data/products.ts";
import { LOCALITIES, STORES } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { CategoryId, Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { topProducts } from "../state/logic.ts";
import { didYouMean } from "../state/search.ts";
import { nearestInStock } from "../lib/availability.ts";
import { useProductSearch, type Sort } from "../lib/useRemote.ts";
import { cx, distanceKm, inr, km } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { ProductCard } from "../components/ProductCard.tsx";
import { SearchBox } from "../components/SearchBox.tsx";
import { Button, EmptyState, ProductImage, SampleBadge, Skeleton, StockBadge, inputBase } from "../components/ui.tsx";


/** Compact locality picker, reused on the product and store pages. */
export function LocalityPicker({ bare }: { bare?: boolean }) {
  const { locality, setLocality } = useDemo();
  return (
    <label className={cx("inline-flex items-center gap-1.5 text-sm", !bare && "h-10 rounded-lg border border-slate-300 bg-white px-3")}>
      <MapPin className="size-4 shrink-0 text-teal-600" />
      <span className="sr-only">Your area in Gurgaon</span>
      <select
        id={bare ? "locality-search" : "locality"}
        className="bg-transparent pr-1 font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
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
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-semibold">Stores near {locality.name}</h2>
        <a href={href("stores")} className="text-xs font-medium text-teal-700 hover:text-teal-900">View all</a>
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
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                  <div className={cx("h-1.5 rounded-full", pct >= 85 ? "bg-teal-500" : pct >= 70 ? "bg-amber-400" : "bg-rose-400")} style={{ width: `${pct}%` }} />
                </div>
                <span className="text-xs tabular-nums text-slate-600">{inStock}/{PRODUCTS.length} items</span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-start gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-teal-600" />
        A pickup reservation takes the units off the shelf count straight away.
      </div>
    </aside>
  );
}

function PopularRow() {
  const { data, locality } = useDemo();
  const top = useMemo(() => topProducts(data, STORES.map((s) => s.id)), [data]);
  return (
    <section aria-labelledby="popular-title">
      <div className="flex items-baseline justify-between">
        <h2 id="popular-title" className="text-base font-semibold">Popular near {locality.name}</h2>
        <span className="text-xs text-slate-500">Most bought this week</span>
      </div>
      <ul className="-mx-4 mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 lg:grid-cols-6">
        {top.map(({ product }) => {
          const near = nearestInStock(product.id, data, locality);
          return (
            <li key={product.id} className="w-40 shrink-0 snap-start sm:w-auto">
              <a href={href("product", product.id)} className="group flex h-full flex-col rounded-lg border border-slate-200 bg-white p-2.5 transition-shadow hover:shadow-md">
                <ProductImage product={product} />
                <p className="mt-2 line-clamp-1 text-sm font-medium text-slate-900 group-hover:text-brand-600">{product.name}</p>
                <p className="text-xs text-slate-500">{inr(product.price)} · {product.unit}</p>
                <div className="mt-2">
                  {near ? <StockBadge qty={near.qty} reorderLevel={product.reorderLevel} compact /> : <StockBadge qty={0} reorderLevel={product.reorderLevel} />}
                </div>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Nothing matched: offer a corrected query ("did you mean …?"), a way back (clear filters) and a few
 * popular products so the page is never a dead end.
 */
function NoResults({ query, category, inStockOnly, popular, onSearch, onClear }: {
  query: string; category: CategoryId | "all"; inStockOnly: boolean; popular: Product[]; onSearch: (q: string) => void; onClear: () => void;
}) {
  const q = query.trim();
  const fix = q ? didYouMean(q, category === "all" ? PRODUCTS : PRODUCTS.filter((p) => p.category === category)) : null;
  const filtered = category !== "all" || inStockOnly;
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
      <div className="mx-auto grid size-11 place-items-center rounded-lg bg-slate-100">
        <PackageSearch className="size-5 text-slate-500" />
      </div>
      <p className="mt-4 font-semibold text-slate-900">No products match</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
        {q ? <>No results for "{q}"{fix ? <> — did you mean <strong className="font-medium text-slate-900">{fix}</strong>?</> : "."}</> : "No products match these filters."}
        {q && !fix && (filtered ? " Try clearing the filters." : " Try a different word, or a Hindi name like doodh, atta or chawal.")}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {fix && <Button onClick={() => onSearch(fix)}>Search for "{fix}"</Button>}
        <Button variant="secondary" onClick={onClear}>Clear filters</Button>
      </div>
      {popular.length > 0 && (
        <div className="mt-8 border-t border-slate-100 pt-5">
          <p className="text-xs font-medium text-slate-500">Popular right now</p>
          <ul className="mt-3 flex flex-wrap justify-center gap-2" aria-label="Popular products">
            {popular.slice(0, 5).map((p) => (
              <li key={p.id}>
                <a href={href("product", p.id)} className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 px-2.5 text-sm text-slate-700 hover:border-slate-300 hover:text-slate-900">
                  <ProductImage product={p} size="sm" className="size-6" />
                  {p.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function Shop() {
  const { data, locality } = useDemo();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | "all">("all");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("nearest");
  const popular = useMemo(() => topProducts(data, STORES.map((s) => s.id)).map((t) => t.product), [data]);
  const search = useProductSearch({ query, category, inStock: inStockOnly, sort });
  const loading = search.loading;
  const results = useMemo(() => (search.value ?? []).map((id) => productById(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)), [search.value]);

  const browsing = !query && category === "all" && !inStockOnly;
  const clear = () => {
    setQuery("");
    setCategory("all");
    setInStockOnly(false);
  };

  return (
    <>
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 pb-6 pt-9 sm:px-6 sm:pt-12">
          <div className="max-w-3xl">
            <SampleBadge>Demo · sample stores and stock</SampleBadge>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-[2.6rem] sm:leading-[1.1]">Know it's in stock before you go.</h1>
            <p className="mt-3 text-base text-slate-600 sm:text-lg">Find nearby stores, check real-time availability and reserve products before visiting.</p>
          </div>

          <div className="mt-7 flex flex-col rounded-xl border border-slate-300 bg-white shadow-sm focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-600/10 sm:flex-row sm:items-center">
            <SearchBox value={query} onChange={setQuery} onCategory={setCategory} popular={popular} />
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
                  category === c.id ? "border-brand-700 bg-brand-700 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900",
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-7 sm:px-6">
        {browsing && <PopularRow />}

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_290px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold" aria-live="polite">
                {loading ? "Checking stores…" : browsing ? "All products" : `${results.length} ${results.length === 1 ? "result" : "results"}`}
                {!loading && <span className="ml-2 text-sm font-normal text-slate-500">near {locality.name}</span>}
              </h2>
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                  <input id="in-stock-only" type="checkbox" className="size-4 rounded accent-teal-600" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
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
              ) : search.error ? (
                <EmptyState icon={PackageSearch} title="Search isn't available right now" body={search.error} action={<Button variant="secondary" onClick={search.retry}>Try again</Button>} />
              ) : results.length === 0 ? (
                <NoResults query={query} category={category} inStockOnly={inStockOnly} popular={popular} onSearch={setQuery} onClear={clear} />
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-4">
                  {results.map((p) => <ProductCard key={p.id} product={p} />)}
                </div>
              )}
            </div>
          </div>

          <div className="hidden min-w-0 space-y-4 xl:block">
            <NearbyStores />
            <a href={href("retailer")} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:border-slate-300">
              Run a store? Open the retailer view <ArrowRight className="size-4 text-slate-400" />
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
