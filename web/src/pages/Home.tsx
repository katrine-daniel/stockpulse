import { ArrowRight, Database, FlaskConical, LayoutDashboard, Lock, Radio, Search, Server } from "lucide-react";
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
    <Card className="overflow-hidden">
      <div className="flex items-center gap-3 border-b border-slate-100 p-4">
        <ProductImage product={product} size="sm" />
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{product.name}</p>
          <p className="text-sm text-slate-500">Near {locality.name} · sample data</p>
        </div>
      </div>
      <ul className="divide-y divide-slate-100 px-4">
        {rows.map((r) => (
          <li key={r.store.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-900">{r.store.name}</p>
              <p className="text-xs text-slate-500">{km(r.distance)} · updated {timeAgo(r.updatedAt)}</p>
            </div>
            <StockBadge qty={r.qty} reorderLevel={product.reorderLevel} compact />
          </li>
        ))}
      </ul>
    </Card>
  );
}

const PARTS = [
  { key: "", icon: Search, title: "Shopper app", body: "Search 30 products, see live stock at each nearby store, reserve for pickup, or set a back-in-stock alert.", cta: "Open the shop" },
  { key: "retailer", icon: LayoutDashboard, title: "Retailer dashboard", body: "Inventory value, restock alerts, pending pickups, stock movement and a full inventory table for each store.", cta: "Open the dashboard" },
  { key: "simulator", icon: FlaskConical, title: "Stockout simulator", body: "Send a crowd after limited stock across several stores and compare outcomes with and without live counts.", cta: "Run the simulator" },
] as const;

const STEPS = [
  { title: "The shelf changes", body: "Every sale, restock and reservation updates that store's count the moment it happens." },
  { title: "Stock is held safely", body: "A reservation takes units off the count in a single conditional update, so two shoppers can never claim the last item." },
  { title: "Shoppers see the truth", body: "Search shows which nearby store has it right now, and how fresh that number is, before anyone travels." },
];

const STACK = [
  { icon: Search, name: "React + TypeScript", note: "Shopper app, dashboard and simulator" },
  { icon: LayoutDashboard, name: "Tailwind CSS", note: "One design system, responsive to phone width" },
  { icon: Server, name: "Fastify API", note: "Orders, restocks, nearby search" },
  { icon: Database, name: "SQLite", note: "Atomic stock updates in transactions" },
  { icon: Radio, name: "Server-Sent Events", note: "Live stock changes pushed to clients" },
  { icon: Lock, name: "Idempotency keys", note: "Retried orders never double-book" },
];

export function Home() {
  const { data } = useDemo();
  let out = 0, low = 0;
  for (const s of STORES) for (const p of PRODUCTS) {
    const st = stockStatus(data.inventory[invKey(s.id, p.id)] ?? 0, p.reorderLevel);
    if (st === "out") out++;
    else if (st === "low") low++;
  }

  return (
    <>
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:py-16">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">How StockPulse works</p>
            <h1 className="mt-2 text-3xl font-bold leading-tight sm:text-[2.6rem]">
              Why do shoppers visit stores only to find items unavailable?
            </h1>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-slate-600">
              Store apps often show stock from the last nightly sync. By evening the shelf is empty but the app still says "in stock", so
              people make wasted trips and online orders get cancelled. StockPulse keeps one live count per store and shows it to shoppers
              before they leave home.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href={href()} className={buttonClass("primary", "lg")}>
                <Search className="size-4" /> Find a product
              </a>
              <a href={href("simulator")} className={buttonClass("secondary", "lg")}>
                <FlaskConical className="size-4" /> See the problem in the simulator
              </a>
            </div>
            <dl className="mt-9 grid max-w-md grid-cols-3 divide-x divide-slate-200 border-y border-slate-200 py-4">
              <div className="pr-4">
                <dt className="text-xs text-slate-500">Empty shelf slots</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-600">{out}</dd>
              </div>
              <div className="px-4">
                <dt className="text-xs text-slate-500">Running low</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600">{low}</dd>
              </div>
              <div className="pl-4">
                <dt className="text-xs text-slate-500">Tracked live</dt>
                <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900">{STORES.length * PRODUCTS.length}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-slate-400">From this demo's data right now: 5 stores × 30 products.</p>
          </div>
          <div className="min-w-0">
            <LivePreview />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <h2 className="text-2xl font-bold">How it works</h2>
        <ol className="mt-6 grid gap-6 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t-2 border-brand-700 pt-4">
              <p className="text-sm font-semibold text-brand-600">Step {i + 1}</p>
              <h3 className="mt-1 text-lg font-bold">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-bold">Three ways to explore</h2>
          <p className="mt-1.5 max-w-2xl text-slate-500">They share one data store. Restock an item in the dashboard and the shopper app updates immediately.</p>
          <div className="mt-6 grid divide-y divide-slate-200 rounded-xl border border-slate-200 md:grid-cols-3 md:divide-x md:divide-y-0">
            {PARTS.map(({ key, icon: Icon, title, body, cta }) => (
              <a key={title} href={href(key)} className="group flex flex-col p-6 transition-colors hover:bg-slate-50">
                <Icon className="size-5 text-brand-600" />
                <h3 className="mt-4 text-base font-bold">{title}</h3>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-600">{body}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
                  {cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <h2 className="text-2xl font-bold">Under the hood</h2>
        <p className="mt-1.5 max-w-2xl text-slate-500">
          The React app talks to a Fastify REST API backed by SQLite: search, stock, reservations, alerts and analytics all read and write the database, and changes are pushed live over Server-Sent Events. If the API can't be reached, the app switches to an offline demo on local data. The API passes a test where 500 requests race for the last 50 units and exactly 50 succeed.
        </p>
        <ul className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          {STACK.map(({ icon: Icon, name, note }) => (
            <li key={name} className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white">
                <Icon className="size-4 text-slate-600" />
              </span>
              <div>
                <p className="font-semibold text-slate-900">{name}</p>
                <p className="text-sm text-slate-500">{note}</p>
              </div>
            </li>
          ))}
        </ul>
        <a href="https://github.com/katrine-daniel/stockpulse" target="_blank" rel="noreferrer" className={buttonClass("secondary", "md", "mt-8")}>
          View the code on GitHub <ArrowRight className="size-4" />
        </a>
      </section>
    </>
  );
}
