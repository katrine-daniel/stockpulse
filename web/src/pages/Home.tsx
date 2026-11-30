import { ArrowRight, BellRing, FlaskConical, LayoutDashboard, MapPin, PackageCheck, Search, ShoppingBag, Store as StoreIcon } from "lucide-react";
import { PRODUCTS, productById } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import { stockStatus, useDemo } from "../state/DemoStore.tsx";
import { availabilityFor } from "../lib/availability.ts";
import { km, timeAgo } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { Card, ProductImage, StockBadge, buttonClass } from "../components/ui.tsx";

function LivePreview() {
  const { data, locality } = useDemo();
  const product = productById("p10")!;
  const rows = availabilityFor(product.id, data, locality);
  return (
    <Card className="overflow-hidden shadow-xl shadow-violet-900/5">
      <div className="flex items-center gap-2 border-b border-neutral-100 px-4 py-3">
        <Search className="size-4 text-neutral-400" />
        <span className="text-sm text-neutral-800">eggs</span>
        <span className="ml-auto inline-flex items-center gap-1 text-xs text-neutral-500">
          <MapPin className="size-3.5" /> {locality.name}
        </span>
      </div>
      <div className="flex items-center gap-3 px-4 pt-4">
        <ProductImage product={product} size="sm" />
        <div className="min-w-0">
          <p className="font-semibold text-neutral-900">{product.name}</p>
          <p className="text-sm text-neutral-500">{product.brand} · {product.unit}</p>
        </div>
      </div>
      <ul className="divide-y divide-neutral-100 px-4 py-2">
        {rows.map((r) => (
          <li key={r.store.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-neutral-900">{r.store.name}</p>
              <p className="text-xs text-neutral-500">{km(r.distance)} · updated {timeAgo(r.updatedAt)}</p>
            </div>
            <StockBadge qty={r.qty} reorderLevel={product.reorderLevel} compact />
          </li>
        ))}
      </ul>
      <div className="border-t border-neutral-100 bg-neutral-50 px-4 py-3">
        <a href={href("product", product.id)} className="inline-flex items-center gap-1 text-sm font-semibold text-violet-700 hover:text-violet-800">
          Reserve for pickup <ArrowRight className="size-4" />
        </a>
      </div>
    </Card>
  );
}

const FEATURES = [
  {
    key: "shop",
    icon: ShoppingBag,
    title: "Shopper app",
    body: "Search 30 products, see live stock at each nearby store, reserve for pickup, or get an alert when it's back.",
    cta: "Start shopping",
  },
  {
    key: "retailer",
    icon: LayoutDashboard,
    title: "Retailer dashboard",
    body: "Inventory value, low-stock and out-of-stock lists, quick restocks, orders and movement history for every store.",
    cta: "Open dashboard",
  },
  {
    key: "simulator",
    icon: FlaskConical,
    title: "Stockout simulator",
    body: "Send a crowd of shoppers after limited stock and compare what happens with and without live availability.",
    cta: "Run the simulator",
  },
] as const;

const STEPS = [
  { icon: StoreIcon, title: "The shelf changes", body: "Every sale, restock and reservation updates the store's count the moment it happens." },
  { icon: PackageCheck, title: "Stock is held safely", body: "A reservation takes units off the count in one step, so two shoppers can never claim the last item." },
  { icon: MapPin, title: "Shoppers see the truth", body: "Search shows which nearby store has it right now, before anyone leaves home." },
];

export function Home() {
  const { data } = useDemo();
  let out = 0, low = 0;
  for (const s of STORES) for (const p of PRODUCTS) {
    const st = stockStatus(data.inventory[invKey(s.id, p.id)] ?? 0, p.reorderLevel);
    if (st === "out") out++;
    else if (st === "low") low++;
  }
  const totalSlots = STORES.length * PRODUCTS.length;

  return (
    <>
      <section className="border-b border-neutral-200/80 bg-white">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-14 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:py-20">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700 ring-1 ring-inset ring-violet-600/15">
              <span className="size-1.5 rounded-full bg-violet-600" /> 5 partner stores across Gurgaon
            </p>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.08] text-neutral-950 sm:text-5xl lg:text-[3.4rem]">
              Know it's on the shelf <span className="text-violet-700">before you leave home.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-neutral-600">
              Shoppers keep driving to stores only to find the shelf empty. StockPulse shows live stock at the stores near you, lets you
              hold an item for pickup, and alerts you when something comes back.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={href("shop")} className={buttonClass("primary", "md", "h-11 px-5")}>
                <Search className="size-4" /> Find a product
              </a>
              <a href={href("retailer")} className={buttonClass("secondary", "md", "h-11 px-5")}>
                <LayoutDashboard className="size-4" /> Retailer dashboard
              </a>
            </div>
            <dl className="mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-neutral-200 pt-6">
              <div>
                <dt className="text-xs text-neutral-500">Empty shelf slots</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-600">{out}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Running low</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600">{low}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Slots tracked live</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-neutral-900">{totalSlots}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-neutral-400">Live from this demo's data: 5 stores × 30 products.</p>
          </div>
          <div className="min-w-0 lg:pl-6">
            <LivePreview />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <h2 className="text-2xl font-extrabold text-neutral-900 sm:text-3xl">Three ways to explore the demo</h2>
        <p className="mt-2 max-w-2xl text-neutral-500">They share the same data. Change stock in the retailer dashboard and the shopper app updates immediately.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {FEATURES.map(({ key, icon: Icon, title, body, cta }) => (
            <a key={key} href={href(key)} className="group flex flex-col rounded-2xl border border-neutral-200/80 bg-white p-6 transition-shadow hover:shadow-lg hover:shadow-neutral-900/5">
              <span className="grid size-10 place-items-center rounded-xl bg-violet-50 text-violet-700">
                <Icon className="size-5" />
              </span>
              <h3 className="mt-5 text-lg font-bold text-neutral-900">{title}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-neutral-600">{body}</p>
              <span className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-violet-700">
                {cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </a>
          ))}
        </div>
      </section>

      <section className="border-y border-neutral-200/80 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <h2 className="text-2xl font-extrabold text-neutral-900 sm:text-3xl">How it works</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="relative">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-neutral-900 font-display text-sm font-bold text-white">{i + 1}</span>
                  <Icon className="size-5 text-violet-600" />
                </div>
                <h3 className="mt-4 font-bold text-neutral-900">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-600">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <Card className="flex flex-col items-start gap-6 p-8 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-violet-600 text-white">
              <BellRing className="size-5" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-900">Try the full loop in a minute</h2>
              <p className="mt-1 max-w-xl text-sm text-neutral-600">
                Open Greek Yogurt (out everywhere) and tap "Notify me". Then restock it in the retailer dashboard and watch the alert arrive.
              </p>
            </div>
          </div>
          <a href={href("product", "p08")} className={buttonClass("primary")}>
            Open Greek Yogurt <ArrowRight className="size-4" />
          </a>
        </Card>
      </section>
    </>
  );
}
