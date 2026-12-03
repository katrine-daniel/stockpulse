import { useMemo, useState } from "react";
import { Clock, List, Map as MapIcon, MapPin, Navigation, Package, Search } from "lucide-react";
import { PRODUCTS, productById } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { Store } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { cx, distanceKm, km } from "../lib/format.ts";
import { href, go } from "../lib/router.ts";
import { PageHeader } from "../components/Layout.tsx";
import { LocalityPicker } from "./Shop.tsx";
import { Card, FreshnessTag, Pill, ProductImage, SampleBadge, Segmented, StockBadge, buttonClass, inputBase } from "../components/ui.tsx";

/** "7:00 AM – 11:00 PM" or "24 hours" → is it open at this moment (local time)? */
export function openNow(hours: string, now = new Date()) {
  if (/24 hours/i.test(hours)) return { open: true, label: "Open 24 hours" };
  const m = hours.match(/(\d+):(\d+)\s*(AM|PM)\s*[–-]\s*(\d+):(\d+)\s*(AM|PM)/i);
  if (!m) return { open: false, label: hours };
  const mins = (h: string, mm: string, ap: string) => ((Number(h) % 12) + (ap.toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(mm);
  const start = mins(m[1], m[2], m[3]);
  const end = mins(m[4], m[5], m[6]);
  const t = now.getHours() * 60 + now.getMinutes();
  const open = t >= start && t < end;
  return { open, label: open ? `Open until ${m[4]}:${m[5]} ${m[6]}` : `Opens ${m[1]}:${m[2]} ${m[3]}` };
}

const directions = (s: Store) => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;

interface Row {
  store: Store;
  distance: number;
  inStock: number;
  units: number;
  lastUpdate: string;
  productQty: number | null;
}

/** Schematic map: real coordinates projected onto a box, no streets or tiles. */
function StoreMap({ rows, selected, onSelect }: { rows: Row[]; selected: string; onSelect: (id: string) => void }) {
  const { locality } = useDemo();
  const pts = [...rows.map((r) => r.store), locality];
  const lat = [Math.min(...pts.map((p) => p.lat)) - 0.012, Math.max(...pts.map((p) => p.lat)) + 0.012];
  const lng = [Math.min(...pts.map((p) => p.lng)) - 0.015, Math.max(...pts.map((p) => p.lng)) + 0.015];
  const W = 640, H = 460;
  const x = (v: number) => ((v - lng[0]) / (lng[1] - lng[0])) * W;
  const y = (v: number) => ((lat[1] - v) / (lat[1] - lat[0])) * H;
  // Pixels per km at this latitude, for the distance rings.
  const pxPerKm = W / ((lng[1] - lng[0]) * 111.32 * Math.cos((locality.lat * Math.PI) / 180));

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-[#eef1ed]">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Map of ${rows.length} sample stores around ${locality.name}`}>
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i}>
            <line x1={(W / 8) * i} x2={(W / 8) * i} y1={0} y2={H} className="stroke-slate-300/50" />
            <line x1={0} x2={W} y1={(H / 8) * i} y2={(H / 8) * i} className="stroke-slate-300/50" />
          </g>
        ))}
        {[2, 4, 6].map((r) => (
          <g key={r}>
            <circle cx={x(locality.lng)} cy={y(locality.lat)} r={r * pxPerKm} className="fill-none stroke-brand-300" strokeDasharray="4 5" />
            <text x={x(locality.lng) + r * pxPerKm * 0.71 + 4} y={y(locality.lat) - r * pxPerKm * 0.71} className="fill-brand-400 text-[11px]">{r} km</text>
          </g>
        ))}
        <g transform={`translate(${x(locality.lng)},${y(locality.lat)})`}>
          <circle r={14} className="fill-brand-700/10" />
          <circle r={6} className="fill-brand-700 stroke-white" strokeWidth={2} />
          <text y={26} textAnchor="middle" className="fill-brand-700 text-[12px] font-semibold">{locality.name}</text>
        </g>
        {rows.map((r) => {
          const sel = r.store.id === selected;
          const q = r.productQty;
          const tone = q === null ? "fill-brand-600" : q === 0 ? "fill-rose-500" : q <= 5 ? "fill-amber-500" : "fill-teal-500";
          return (
            <g key={r.store.id} transform={`translate(${x(r.store.lng)},${y(r.store.lat)})`} onClick={() => onSelect(r.store.id)} className="cursor-pointer" role="button" aria-label={r.store.name}>
              {sel && <circle r={20} className="fill-none stroke-brand-700" strokeWidth={2} />}
              <path d="M0 -24 C-9 -24 -13 -17 -13 -11 C-13 -3 0 6 0 6 C0 6 13 -3 13 -11 C13 -17 9 -24 0 -24 Z" className={cx(tone, "stroke-white")} strokeWidth={2} />
              <text y={-8} textAnchor="middle" className="fill-white text-[11px] font-bold">{q === null ? r.store.name[0] : q}</text>
              <text y={22} textAnchor="middle" className={cx("text-[12px]", sel ? "fill-slate-900 font-semibold" : "fill-slate-600")}>{r.store.area}</text>
            </g>
          );
        })}
      </svg>
      <p className="absolute bottom-2 left-3 rounded bg-white/85 px-2 py-0.5 text-[11px] text-slate-500">Schematic of sample store locations · not a street map</p>
    </div>
  );
}

export function Stores({ initial }: { initial?: string }) {
  const { data, locality } = useDemo();
  const [view, setView] = useState<"list" | "map">("list");
  const [productId, setProductId] = useState("");
  const [selected, setSelected] = useState(initial && STORES.some((s) => s.id === initial) ? initial : "");
  const [query, setQuery] = useState("");

  const rows = useMemo<Row[]>(
    () =>
      STORES.map((store) => {
        let inStock = 0, units = 0, lastUpdate = "";
        for (const p of PRODUCTS) {
          const k = invKey(store.id, p.id);
          const q = data.inventory[k] ?? 0;
          units += q;
          if (q > 0) inStock++;
          if ((data.updatedAt[k] ?? "") > lastUpdate) lastUpdate = data.updatedAt[k];
        }
        return { store, distance: distanceKm(locality, store), inStock, units, lastUpdate, productQty: productId ? data.inventory[invKey(store.id, productId)] ?? 0 : null };
      }).sort((a, b) => a.distance - b.distance),
    [data, locality, productId],
  );

  const focus = rows.find((r) => r.store.id === selected) ?? rows[0];
  const product = productId ? productById(productId) : undefined;

  const storeProducts = PRODUCTS.map((p) => ({ p, q: data.inventory[invKey(focus.store.id, p.id)] ?? 0, at: data.updatedAt[invKey(focus.store.id, p.id)] }))
    .filter((x) => !query || x.p.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.q > 0) - Number(a.q > 0) || a.p.name.localeCompare(b.p.name));

  const select = (id: string) => {
    setSelected(id);
    history.replaceState(null, "", href("stores", id));
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Stores"
        title="Stores near you"
        sub="Five sample partner stores across Gurgaon. Distances are from the area you pick, not your device's location."
        action={<LocalityPicker />}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-w-0 basis-full items-center gap-2 text-sm sm:basis-auto">
          <span className="shrink-0 text-slate-600">Check stock of</span>
          <select id="stores-product" className={cx(inputBase, "h-10 min-w-0 flex-1 sm:w-64")} value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Any product</option>
            {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <Segmented label="View" value={view} onChange={setView} options={[{ value: "list", label: <span className="inline-flex items-center gap-1.5"><List className="size-4" />List</span> }, { value: "map", label: <span className="inline-flex items-center gap-1.5"><MapIcon className="size-4" />Map</span> }]} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {view === "map" ? (
            <StoreMap rows={rows} selected={focus.store.id} onSelect={select} />
          ) : (
            <ul className="space-y-3">
              {rows.map((r) => {
                const hours = openNow(r.store.hours);
                const sel = r.store.id === focus.store.id;
                return (
                  <li key={r.store.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => select(r.store.id)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), select(r.store.id))}
                      className={cx("flex cursor-pointer flex-col gap-3 rounded-xl border bg-white p-4 transition-colors sm:flex-row sm:items-center", sel ? "border-brand-700 ring-1 ring-brand-700" : "border-slate-200 hover:border-slate-300")}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">{r.store.name}</p>
                          <span className="text-sm tabular-nums text-slate-500">{km(r.distance)}</span>
                        </div>
                        <p className="mt-0.5 flex items-center gap-1 text-sm text-slate-500"><MapPin className="size-3.5 shrink-0" />{r.store.area}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span className={cx("inline-flex items-center gap-1 text-xs font-medium", hours.open ? "text-teal-700" : "text-slate-500")}><Clock className="size-3.5" />{hours.label}</span>
                          <FreshnessTag updatedAt={r.lastUpdate} />
                        </div>
                      </div>
                      <div className="flex items-center gap-3 sm:flex-col sm:items-end">
                        {product ? (
                          <StockBadge qty={r.productQty ?? 0} reorderLevel={product.reorderLevel} />
                        ) : (
                          <span className="text-sm text-slate-600"><span className="font-semibold tabular-nums text-slate-900">{r.inStock}</span>/{PRODUCTS.length} items in stock</span>
                        )}
                        <a href={directions(r.store)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className={buttonClass("secondary", "sm")}>
                          <Navigation className="size-3.5" /> Directions
                        </a>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Card className="flex min-w-0 flex-col lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)]">
          <div className="border-b border-slate-100 p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">{focus.store.name}</h2>
                <p className="mt-0.5 text-sm text-slate-500">{focus.store.address}</p>
              </div>
              <Pill tone="neutral">{km(focus.distance)}</Pill>
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
              <div><dt className="text-xs text-slate-500">Items in stock</dt><dd className="font-semibold tabular-nums">{focus.inStock}/{PRODUCTS.length}</dd></div>
              <div><dt className="text-xs text-slate-500">Units on shelf</dt><dd className="font-semibold tabular-nums">{focus.units}</dd></div>
              <div><dt className="text-xs text-slate-500">Hours</dt><dd className="font-semibold">{focus.store.hours}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <a href={directions(focus.store)} target="_blank" rel="noreferrer" className={buttonClass("primary", "sm")}><Navigation className="size-3.5" /> Get directions</a>
              <SampleBadge />
            </div>
          </div>
          <div className="border-b border-slate-100 p-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input id="store-search" type="search" aria-label={`Search ${focus.store.name}'s stock`} className={cx(inputBase, "h-9 w-full pl-9")} placeholder="Search this store's shelf" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          <ul className="max-h-96 flex-1 divide-y divide-slate-100 overflow-y-auto lg:max-h-none">
            {storeProducts.length === 0 && <li className="flex flex-col items-center gap-2 p-8 text-sm text-slate-500"><Package className="size-5" />No products match.</li>}
            {storeProducts.map(({ p, q, at }) => (
              <li key={p.id}>
                <button onClick={() => go("product", p.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                  <ProductImage product={p} size="sm" className="size-9" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-900">{p.name}</span>
                    <FreshnessTag updatedAt={at} />
                  </span>
                  <StockBadge qty={q} reorderLevel={p.reorderLevel} compact />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
