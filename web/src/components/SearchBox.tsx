import { useId, useMemo, useRef, useState } from "react";
import { LayoutGrid, Search, SpellCheck, TrendingUp, X } from "lucide-react";
import { CATEGORIES, PRODUCTS, productById } from "../data/products.ts";
import type { CategoryId, Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { didYouMean, matchProduct } from "../state/search.ts";
import { nearestInStock } from "../lib/availability.ts";
import { useProductSearch } from "../lib/useRemote.ts";
import { cx, km } from "../lib/format.ts";
import { go } from "../lib/router.ts";
import { ProductImage } from "./ui.tsx";

type Suggestion =
  | { kind: "product"; product: Product; alias?: { word: string; means: string } }
  | { kind: "correction"; query: string }
  | { kind: "category"; id: CategoryId; name: string }
  | { kind: "popular"; product: Product };

/** Product search with live suggestions. Arrow keys move, Enter opens, Esc closes. */
export function SearchBox({ value, onChange, onCategory, popular }: { value: string; onChange: (v: string) => void; onCategory: (id: CategoryId) => void; popular: Product[] }) {
  const { data, locality } = useDemo();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);

  // Suggestions come from the same search as the results: the API when connected, local data offline.
  const hits = useProductSearch({ query: value, category: "all", inStock: false, sort: "nearest", limit: 6, enabled: value.trim() !== "" });

  const items = useMemo<Suggestion[]>(() => {
    const q = value.trim().toLowerCase();
    if (!q) return popular.slice(0, 5).map((product) => ({ kind: "popular", product }));
    const cats = CATEGORIES.filter((c) => c.name.toLowerCase().includes(q)).map((c) => ({ kind: "category" as const, id: c.id, name: c.name }));
    const prods = (hits.value ?? [])
      .map((id) => productById(id))
      .filter((p): p is Product => Boolean(p))
      // Show which alias matched, e.g. "doodh → Toned Milk".
      .map((product) => ({ kind: "product" as const, product, alias: matchProduct(product, q)?.alias }));
    const fix = !hits.loading && prods.length === 0 && cats.length === 0 ? didYouMean(q, PRODUCTS) : null;
    return [...prods, ...cats.slice(0, 2), ...(fix ? [{ kind: "correction" as const, query: fix }] : [])];
  }, [value, popular, hits.value, hits.loading]);

  const pick = (s: Suggestion) => {
    setOpen(false);
    if (s.kind === "category") {
      onChange("");
      onCategory(s.id);
    } else if (s.kind === "correction") {
      onChange(s.query);
      setOpen(true);
      setActive(-1);
      input.current?.focus();
    } else go("product", s.product.id);
  };

  const showList = open && items.length > 0;

  return (
    <div className="relative flex-1">
      <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
      <input
        ref={input}
        id="shop-search"
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className="h-13 w-full bg-transparent pl-12 pr-10 text-base [&::-webkit-search-cancel-button]:appearance-none text-slate-900 placeholder:text-slate-400 focus:outline-none"
        placeholder="Search for milk, atta, sunscreen…"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(-1, a - 1));
          } else if (e.key === "Enter") {
            if (showList && active >= 0) pick(items[active]);
            else setOpen(false);
          } else if (e.key === "Escape") setOpen(false);
        }}
        aria-label="Search products"
      />
      {value && (
        <button className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700" onClick={() => { onChange(""); input.current?.focus(); }} aria-label="Clear search">
          <X className="size-4" />
        </button>
      )}

      {showList && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {!value.trim() && <li className="px-4 pb-1 pt-2 text-xs font-medium text-slate-400">Popular near {locality.name}</li>}
          {items.map((s, i) => {
            const p = s.kind === "category" || s.kind === "correction" ? null : s.product;
            const near = p ? nearestInStock(p.id, data, locality) : undefined;
            return (
              <li
                key={s.kind === "category" ? s.id : s.kind === "correction" ? `fix-${s.query}` : `${s.kind}-${s.product.id}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={active === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
                onMouseEnter={() => setActive(i)}
                className={cx("flex cursor-pointer items-center gap-3 px-4 py-2", active === i && "bg-slate-50")}
              >
                {s.kind === "correction" ? (
                  <>
                    <span className="grid size-9 place-items-center rounded-md bg-teal-50"><SpellCheck className="size-4 text-teal-700" /></span>
                    <span className="flex-1 text-sm text-slate-600">Did you mean <span className="font-medium text-slate-900">{s.query}</span>?</span>
                  </>
                ) : s.kind === "category" ? (
                  <>
                    <span className="grid size-9 place-items-center rounded-md bg-slate-100"><LayoutGrid className="size-4 text-slate-500" /></span>
                    <span className="flex-1 text-sm text-slate-800">{s.name}</span>
                    <span className="text-xs text-slate-400">Category</span>
                  </>
                ) : (
                  <>
                    <ProductImage product={s.product} size="sm" className="size-9" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-900">
                        {s.kind === "product" && s.alias && <><span className="font-normal text-slate-500">{s.alias.word} →</span>{" "}</>}
                        {s.product.name}
                      </span>
                      <span className="block truncate text-xs text-slate-500">{s.product.brand} · {s.product.unit}</span>
                    </span>
                    {s.kind === "popular" && <TrendingUp className="size-4 text-slate-300" />}
                    <span className={cx("shrink-0 text-xs font-medium", near ? "text-teal-700" : "text-rose-600")}>
                      {near ? `${near.qty} at ${km(near.distance)}` : "Out of stock"}
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
