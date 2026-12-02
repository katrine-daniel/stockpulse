import { useState } from "react";
import { Bell, BellRing, Clock, MapPin } from "lucide-react";
import type { Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { availabilityFor, type StoreAvailability } from "../lib/availability.ts";
import { cx, inr, km, timeAgo } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { Button, ProductImage, StockBadge } from "./ui.tsx";
import { ReserveDialog } from "./ReserveDialog.tsx";
import { useToast } from "./Toast.tsx";

/** One bar per store, nearest first: teal = in stock, amber = low, grey = out. */
export function StoreBars({ avail, reorderLevel }: { avail: StoreAvailability[]; reorderLevel: number }) {
  return (
    <div className="flex gap-1" aria-hidden="true">
      {avail.map((a) => (
        <span
          key={a.store.id}
          title={`${a.store.name}: ${a.qty}`}
          className={cx("h-1.5 flex-1 rounded-sm", a.qty === 0 ? "bg-slate-200" : a.qty <= reorderLevel ? "bg-amber-400" : "bg-teal-500")}
        />
      ))}
    </div>
  );
}

export function ProductCard({ product }: { product: Product }) {
  const { data, locality, hasAlert, toggleAlert } = useDemo();
  const toast = useToast();
  const [reserving, setReserving] = useState(false);
  const avail = availabilityFor(product.id, data, locality);
  const inStock = avail.filter((a) => a.qty > 0);
  const nearest = inStock[0];
  const off = Math.round((1 - product.price / product.mrp) * 100);
  const subscribed = hasAlert(product.id);

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-shadow hover:shadow-md">
      <div className="relative">
        <ProductImage product={product} className="rounded-none" />
        {off > 0 && <span className="absolute left-2 top-2 rounded bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold text-slate-800 shadow-sm">{off}% off</span>}
      </div>

      <div className="flex flex-1 flex-col p-3 sm:p-4">
        <p className="truncate text-xs text-slate-500">{product.brand} · {product.unit}</p>
        <h3 className="mt-0.5 font-sans text-[15px] leading-snug font-semibold">
          <a href={href("product", product.id)} className="text-slate-900 after:absolute after:inset-0 hover:text-brand-700 focus-visible:outline-none">
            {product.name}
          </a>
        </h3>
        <p className="mt-1.5 flex items-baseline gap-1.5">
          <span className="text-base font-bold tabular-nums text-slate-900">{inr(product.price)}</span>
          {product.mrp > product.price && <span className="text-xs text-slate-400 line-through tabular-nums">{inr(product.mrp)}</span>}
        </p>

        <div className="mt-3 flex flex-1 flex-col gap-2 border-t border-slate-100 pt-3">
          {nearest ? (
            <>
              <StockBadge qty={nearest.qty} reorderLevel={product.reorderLevel} />
              <p className="flex items-center gap-1 text-xs text-slate-600">
                <MapPin className="size-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{nearest.store.name}</span>
                <span className="shrink-0 text-slate-400">· {km(nearest.distance)}</span>
              </p>
              <p className="flex items-center gap-1 text-xs text-slate-400">
                <Clock className="size-3.5 shrink-0" /> Updated {timeAgo(nearest.updatedAt)}
              </p>
              <div className="mt-auto pt-1">
                <StoreBars avail={avail} reorderLevel={product.reorderLevel} />
                <p className="mt-1 text-[11px] text-slate-500">In stock at {inStock.length} of {avail.length} nearby stores</p>
              </div>
              <Button size="sm" className="relative z-10 mt-1 w-full" onClick={() => setReserving(true)}>
                Reserve for pickup
              </Button>
            </>
          ) : (
            <>
              <StockBadge qty={0} reorderLevel={product.reorderLevel} />
              <p className="text-xs text-slate-500">Not available at any store near {locality.name}.</p>
              <div className="mt-auto pt-1">
                <StoreBars avail={avail} reorderLevel={product.reorderLevel} />
              </div>
              <Button
                size="sm"
                variant={subscribed ? "secondary" : "primary"}
                className="relative z-10 mt-1 w-full"
                onClick={() => {
                  toggleAlert(product.id);
                  toast(subscribed ? { tone: "info", title: "Alert removed" } : { tone: "success", title: "Back-in-stock alert on", body: `We'll tell you when ${product.name} is back nearby.` });
                }}
              >
                {subscribed ? <BellRing className="size-3.5" /> : <Bell className="size-3.5" />}
                {subscribed ? "Alert on" : "Notify me"}
              </Button>
            </>
          )}
        </div>
      </div>

      {reserving && nearest && (
        <ReserveDialog product={product} store={nearest.store} distance={nearest.distance} onClose={() => setReserving(false)} />
      )}
    </article>
  );
}
