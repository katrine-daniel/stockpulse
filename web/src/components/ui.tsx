import { useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import {
  Apple, Banana, Bean, Carrot, Cherry, Citrus, Coffee, Cookie, Croissant, CupSoda, Cuboid, Droplet, Droplets, Egg,
  IceCreamBowl, Leaf, LeafyGreen, Milk, Mountain, Nut, Popcorn, Sandwich, ShowerHead, Soup, SprayCan, Star, Sun,
  Utensils, WashingMachine, Wheat,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { categoryById } from "../data/products.ts";
import type { IconName, Product } from "../data/types.ts";
import { cx, timeAgo } from "../lib/format.ts";
import { freshness, stockStatus } from "../state/logic.ts";

const FRESH = {
  fresh: { dot: "bg-teal-500", label: "Fresh count" },
  recent: { dot: "bg-amber-400", label: "Counted recently" },
  stale: { dot: "bg-slate-300", label: "Older count" },
} as const;

/** How recent a stock count is: teal under 30 min, amber under 3 h, grey older. */
export function FreshnessTag({ updatedAt, className }: { updatedAt?: string; className?: string }) {
  const f = freshness(updatedAt);
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-xs text-slate-500", className)} title={`${FRESH[f].label}. Sample data: times are simulated.`}>
      <span className={cx("size-1.5 shrink-0 rounded-full", FRESH[f].dot)} aria-hidden="true" />
      {updatedAt ? `Updated ${timeAgo(updatedAt)}` : "Not counted yet"}
    </span>
  );
}

/** Marks numbers that come from the demo's sample data, not a real store. */
export function SampleBadge({ children = "Sample data" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
      {children}
    </span>
  );
}

const PRODUCT_ICONS: Record<IconName, LucideIcon> = {
  Apple, Banana, Bean, Carrot, Cherry, Citrus, Coffee, Cookie, Croissant, CupSoda, Cuboid, Droplet, Droplets, Egg,
  IceCreamBowl, Leaf, LeafyGreen, Milk, Mountain, Nut, Popcorn, Sandwich, ShowerHead, Soup, SprayCan, Sun,
  Utensils, WashingMachine, Wheat,
};

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand-700 text-white hover:bg-brand-800 shadow-sm disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none",
  secondary: "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:text-slate-400 disabled:bg-slate-50",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-300",
  danger: "bg-white text-rose-700 border border-rose-200 hover:bg-rose-50",
  success: "bg-teal-600 text-white hover:bg-teal-700 shadow-sm",
};
const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-md",
  md: "h-10 px-4 text-sm gap-2 rounded-lg",
  lg: "h-12 px-5 text-[15px] gap-2 rounded-lg",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra?: string) {
  return cx(
    "inline-flex shrink-0 items-center justify-center font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed",
    VARIANTS[variant],
    SIZES[size],
    extra,
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button type="button" className={buttonClass(variant, size, className)} {...rest} />;
}

/** Product photo from web/public/products, with a category icon tile if the photo can't load. */
export function ProductImage({ product, size = "md", className }: { product: Product; size?: "sm" | "md" | "lg"; className?: string }) {
  const [failed, setFailed] = useState(false);
  const cat = categoryById(product.category);
  const Icon = PRODUCT_ICONS[product.icon];
  const box = size === "sm" ? "size-11 rounded-md" : size === "lg" ? "aspect-square w-full rounded-xl" : "aspect-[3/2] w-full rounded-lg";
  const icon = size === "sm" ? "size-5" : size === "lg" ? "size-24" : "size-12";
  return (
    <div className={cx("relative grid shrink-0 place-items-center overflow-hidden bg-slate-100", failed && cat.tile, box, className)}>
      {failed ? (
        <Icon className={cx(icon, cat.ink)} strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <img
          src={`${import.meta.env.BASE_URL}products/${product.id}.jpg`}
          alt={size === "sm" ? "" : product.name}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      )}
    </div>
  );
}

const STATUS = {
  ok: { box: "bg-teal-50 text-teal-800 border-teal-200", dot: "bg-teal-500" },
  low: { box: "bg-amber-50 text-amber-800 border-amber-200", dot: "bg-amber-500" },
  out: { box: "bg-rose-50 text-rose-700 border-rose-200", dot: "bg-rose-500" },
} as const;

export function StockBadge({ qty, reorderLevel, compact }: { qty: number; reorderLevel: number; compact?: boolean }) {
  const s = stockStatus(qty, reorderLevel);
  const label = s === "out" ? "Out of stock" : s === "low" ? (compact ? `Low · ${qty}` : `Low stock · ${qty} left`) : `In stock · ${qty}`;
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", STATUS[s].box)}>
      <span className={cx("size-1.5 rounded-full", STATUS[s].dot)} />
      {label}
    </span>
  );
}

export type Tone = "neutral" | "brand" | "green" | "amber" | "rose" | "sky";

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const t = {
    neutral: "bg-slate-100 text-slate-700",
    brand: "bg-brand-50 text-brand-700",
    green: "bg-teal-50 text-teal-800",
    amber: "bg-amber-50 text-amber-800",
    rose: "bg-rose-50 text-rose-700",
    sky: "bg-sky-50 text-sky-700",
  }[tone];
  return <span className={cx("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", t)}>{children}</span>;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]", className)}>{children}</div>;
}

export function SectionTitle({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-base font-bold sm:text-lg">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-slate-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
      <div className="grid size-11 place-items-center rounded-lg bg-slate-100">
        <Icon className="size-5 text-slate-500" />
      </div>
      <p className="mt-4 font-semibold text-slate-900">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-slate-500">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-slate-200/70", className)} />;
}

/** A KPI: label, big number, optional hint. Icons stay small and neutral so the numbers lead. */
export function Stat({ label, value, hint, icon: Icon, tone = "neutral" }: { label: string; value: ReactNode; hint?: ReactNode; icon: LucideIcon; tone?: "neutral" | "amber" | "rose" | "brand" | "teal" }) {
  const iconTone = { neutral: "text-slate-400", amber: "text-amber-600", rose: "text-rose-600", brand: "text-brand-600", teal: "text-teal-600" }[tone];
  return (
    <div className="min-w-0 px-5 py-4">
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-slate-500">
        <Icon className={cx("size-4", iconTone)} />
        {label}
      </p>
      <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function Stars({ rating, reviews }: { rating: number; reviews: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
      <Star className="size-3.5 fill-amber-400 text-amber-400" />
      <span className="font-medium text-slate-700">{rating.toFixed(1)}</span>
      <span>({reviews})</span>
    </span>
  );
}

/** Input style without a width or height, for controls that size themselves. */
export const inputBase =
  "rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-600/15 focus:outline-none";
export const inputClass = `${inputBase} h-10 w-full`;

/** Segmented control used for filters and modes. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-0.5" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "h-8 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
            value === o.value ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
