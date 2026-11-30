import { Bell, BellRing, MapPin } from "lucide-react";
import type { Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { availabilityFor } from "../lib/availability.ts";
import { cx, inr, km } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { ProductImage, StockBadge } from "./ui.tsx";
import { useToast } from "./Toast.tsx";

export function ProductCard({ product }: { product: Product }) {
  const { data, locality, hasAlert, toggleAlert } = useDemo();
  const toast = useToast();
  const avail = availabilityFor(product.id, data, locality);
  const inStock = avail.filter((a) => a.qty > 0);
  const nearest = inStock[0];
  const off = Math.round((1 - product.price / product.mrp) * 100);
  const subscribed = hasAlert(product.id);

  return (
    <article className="group relative flex flex-col rounded-2xl border border-neutral-200/80 bg-white p-3 transition-shadow hover:shadow-lg hover:shadow-neutral-900/5">
      <div className="relative">
        <ProductImage product={product} />
        {off > 0 && <span className="absolute left-2 top-2 rounded-md bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 shadow-sm">{off}% off</span>}
      </div>
      <div className="flex flex-1 flex-col px-1 pt-3">
        <p className="text-xs font-medium text-neutral-500">{product.brand}</p>
        <h3 className="mt-0.5 font-sans text-[15px] font-semibold leading-snug text-neutral-900">
          <a href={href("product", product.id)} className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
            {product.name}
          </a>
        </h3>
        <p className="text-xs text-neutral-500">{product.unit}</p>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="font-display text-lg font-bold tabular-nums">{inr(product.price)}</span>
          {product.mrp > product.price && <span className="text-xs text-neutral-400 line-through tabular-nums">{inr(product.mrp)}</span>}
        </div>

        <div className="mt-auto border-t border-neutral-100 pt-3">
          {nearest ? (
            <div className="space-y-1.5">
              <StockBadge qty={nearest.qty} reorderLevel={product.reorderLevel} />
              <p className="flex items-center gap-1 text-xs text-neutral-500">
                <MapPin className="size-3.5 shrink-0" />
                <span className="truncate">{nearest.store.name} · {km(nearest.distance)}</span>
              </p>
              <p className="text-xs text-neutral-400">In stock at {inStock.length} of {avail.length} stores</p>
            </div>
          ) : (
            <div className="space-y-2">
              <StockBadge qty={0} reorderLevel={product.reorderLevel} />
              <button
                type="button"
                onClick={() => {
                  toggleAlert(product.id);
                  toast(subscribed ? { tone: "info", title: "Alert removed" } : { tone: "success", title: "We'll let you know", body: `You'll get an alert when ${product.name} is back in stock nearby.` });
                }}
                className={cx(
                  "relative z-10 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors",
                  subscribed ? "bg-violet-50 text-violet-700 hover:bg-violet-100" : "bg-neutral-900 text-white hover:bg-neutral-800",
                )}
              >
                {subscribed ? <BellRing className="size-3.5" /> : <Bell className="size-3.5" />}
                {subscribed ? "Alert on" : "Notify me"}
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
