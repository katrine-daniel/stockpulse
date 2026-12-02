import { useState } from "react";
import { ArrowLeft, Bell, BellRing, Clock, MapPin, PackageX, ShieldCheck, TriangleAlert } from "lucide-react";
import { categoryById, productById } from "../data/products.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { alternativesFor, availabilityFor, type StoreAvailability } from "../lib/availability.ts";
import { inr, km, timeAgo } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { LocalityPicker } from "./Shop.tsx";
import { ProductCard } from "../components/ProductCard.tsx";
import { ReserveDialog } from "../components/ReserveDialog.tsx";
import { Button, Card, EmptyState, ProductImage, SectionTitle, StockBadge, Stars, buttonClass } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";

export function ProductDetail({ id }: { id: string }) {
  const { data, locality, hasAlert, toggleAlert } = useDemo();
  const toast = useToast();
  const [reserving, setReserving] = useState<StoreAvailability | null>(null);
  const product = productById(id);

  if (!product) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <EmptyState icon={PackageX} title="Product not found" body="This product doesn't exist in the demo catalogue." action={<a className={buttonClass("secondary")} href={href("shop")}>Back to shop</a>} />
      </div>
    );
  }

  const avail = availabilityFor(product.id, data, locality);
  const inStock = avail.filter((a) => a.qty > 0);
  const allOut = inStock.length === 0;
  const alternatives = alternativesFor(product, data, locality);
  const subscribed = hasAlert(product.id);
  const alert = data.alerts.find((a) => a.productId === product.id);
  const off = Math.round((1 - product.price / product.mrp) * 100);

  const toggle = () => {
    toggleAlert(product.id);
    toast(
      subscribed
        ? { tone: "info", title: "Alert removed", body: `You won't be notified about ${product.name}.` }
        : { tone: "success", title: "Back-in-stock alert on", body: `We'll tell you as soon as a store near ${locality.name} has it.` },
    );
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a href={href()} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-brand-700">
          <ArrowLeft className="size-4" /> All products
        </a>
        <LocalityPicker />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-10">
        <div className="min-w-0">
          <ProductImage product={product} size="lg" className="max-h-[28rem] lg:sticky lg:top-24" />
        </div>

        <div className="min-w-0">
          <p className="text-sm font-medium text-brand-600">{categoryById(product.category).name}</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{product.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
            <span>{product.brand}</span>
            <span aria-hidden="true">·</span>
            <span>{product.unit}</span>
            <span aria-hidden="true">·</span>
            <Stars rating={product.rating} reviews={product.reviews} />
          </div>
          <div className="mt-5 flex items-baseline gap-2">
            <span className="font-display text-3xl font-bold tabular-nums">{inr(product.price)}</span>
            {product.mrp > product.price && (
              <>
                <span className="text-slate-400 line-through tabular-nums">MRP {inr(product.mrp)}</span>
                <span className="rounded bg-teal-50 px-1.5 py-0.5 text-xs font-semibold text-teal-800">{off}% off</span>
              </>
            )}
          </div>
          <p className="mt-4 max-w-prose leading-relaxed text-slate-600">{product.description}</p>
          <p className="mt-2 text-xs text-slate-400">SKU {product.sku}</p>

          {allOut && (
            <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50/60 p-4">
              <div className="flex items-start gap-3">
                <TriangleAlert className="mt-0.5 size-5 shrink-0 text-rose-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-rose-900">Out of stock at every store near {locality.name}</p>
                  <p className="mt-0.5 text-sm text-rose-800/80">
                    {alert?.notifiedAt ? "Good news: it came back in stock. Check the stores below." : "Turn on an alert and we'll tell you the moment a store restocks it. Similar products in stock are below."}
                  </p>
                  <Button className="mt-3" variant={subscribed ? "secondary" : "primary"} size="sm" onClick={toggle}>
                    {subscribed ? <BellRing className="size-4" /> : <Bell className="size-4" />}
                    {subscribed ? "Alert on · tap to turn off" : "Notify me when it's back"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          <Card className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-base font-bold">Availability near {locality.name}</h2>
                <p className="text-sm text-slate-500">In stock at {inStock.length} of {avail.length} stores</p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-teal-700">
                <span className="size-1.5 animate-pulse rounded-full bg-teal-500" /> Live counts
              </span>
            </div>
            <ul className="divide-y divide-slate-100">
              {avail.map((a) => (
                <li key={a.store.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium text-slate-900">{a.store.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{a.store.area} · {km(a.distance)}</span>
                      <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />updated {timeAgo(a.updatedAt)}</span>
                    </p>
                  </div>
                  <StockBadge qty={a.qty} reorderLevel={product.reorderLevel} />
                  <Button size="sm" variant={a.qty > 0 ? "primary" : "secondary"} disabled={a.qty === 0} onClick={() => setReserving(a)} aria-label={`Reserve at ${a.store.name}`}>
                    {a.qty > 0 ? "Reserve" : "Unavailable"}
                  </Button>
                </li>
              ))}
            </ul>
            <p className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-xs text-slate-500">
              <ShieldCheck className="size-4 shrink-0 text-teal-600" />
              Reserving takes the units off the store's count instantly, so the last item can't be sold twice.
            </p>
          </Card>
        </div>
      </div>

      {alternatives.length > 0 && (
        <section className="mt-14">
          <SectionTitle
            title={allOut ? "In stock alternatives" : "You might also like"}
            sub={allOut ? `Similar ${categoryById(product.category).name.toLowerCase()} available near ${locality.name} right now.` : "Similar products in stock nearby."}
          />
          <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {alternatives.map((x) => <ProductCard key={x.product.id} product={x.product} />)}
          </div>
        </section>
      )}

      {reserving && (
        <ReserveDialog product={product} store={reserving.store} distance={reserving.distance} onClose={() => setReserving(null)} />
      )}
    </div>
  );
}
