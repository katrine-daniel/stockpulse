import type { ReactNode, ButtonHTMLAttributes } from "react";
import {
  Apple, Banana, Bean, Carrot, Cherry, Citrus, Coffee, Cookie, Croissant, CupSoda, Cuboid, Droplet, Droplets, Egg,
  IceCreamBowl, Leaf, LeafyGreen, Milk, Mountain, Nut, Popcorn, Sandwich, ShowerHead, Soup, SprayCan, Star, Sun,
  Utensils, WashingMachine, Wheat,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { categoryById } from "../data/products.ts";
import type { IconName, Product } from "../data/types.ts";

const PRODUCT_ICONS: Record<IconName, LucideIcon> = {
  Apple, Banana, Bean, Carrot, Cherry, Citrus, Coffee, Cookie, Croissant, CupSoda, Cuboid, Droplet, Droplets, Egg,
  IceCreamBowl, Leaf, LeafyGreen, Milk, Mountain, Nut, Popcorn, Sandwich, ShowerHead, Soup, SprayCan, Sun,
  Utensils, WashingMachine, Wheat,
};
import { cx } from "../lib/format.ts";
import { stockStatus } from "../state/DemoStore.tsx";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-violet-600 text-white hover:bg-violet-700 shadow-sm shadow-violet-600/20 disabled:bg-violet-300 disabled:shadow-none",
  secondary: "bg-white text-neutral-800 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-50 disabled:text-neutral-400",
  ghost: "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:text-neutral-300",
  danger: "bg-white text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-50",
};
const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-lg",
  md: "h-10 px-4 text-sm gap-2 rounded-xl",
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

export function ProductImage({ product, size = "md", className }: { product: Product; size?: "sm" | "md" | "lg"; className?: string }) {
  const cat = categoryById(product.category);
  const Icon = PRODUCT_ICONS[product.icon];
  const box = size === "sm" ? "size-11 rounded-lg" : size === "lg" ? "aspect-square w-full rounded-3xl" : "aspect-[4/3] w-full rounded-xl";
  const icon = size === "sm" ? "size-5" : size === "lg" ? "size-28" : "size-14";
  return (
    <div className={cx("relative grid shrink-0 place-items-center overflow-hidden", cat.tile, box, className)} aria-hidden="true">
      {size !== "sm" && (
        <div className="absolute inset-0 opacity-[0.35] [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:14px_14px] text-white" />
      )}
      <Icon className={cx(icon, cat.ink, "relative")} strokeWidth={size === "lg" ? 1.25 : 1.5} />
    </div>
  );
}

export function StockBadge({ qty, reorderLevel, compact }: { qty: number; reorderLevel: number; compact?: boolean }) {
  const s = stockStatus(qty, reorderLevel);
  const styles = {
    ok: "bg-emerald-50 text-emerald-700 ring-emerald-600/15",
    low: "bg-amber-50 text-amber-800 ring-amber-600/20",
    out: "bg-rose-50 text-rose-700 ring-rose-600/15",
  }[s];
  const dot = { ok: "bg-emerald-500", low: "bg-amber-500", out: "bg-rose-500" }[s];
  const label = s === "out" ? "Out of stock" : s === "low" ? (compact ? `Low · ${qty}` : `Only ${qty} left`) : compact ? `${qty} in stock` : `${qty} in stock`;
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap", styles)}>
      <span className={cx("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "violet" | "green" | "amber" | "rose" | "sky" }) {
  const t = {
    neutral: "bg-neutral-100 text-neutral-700",
    violet: "bg-violet-50 text-violet-700",
    green: "bg-emerald-50 text-emerald-700",
    amber: "bg-amber-50 text-amber-800",
    rose: "bg-rose-50 text-rose-700",
    sky: "bg-sky-50 text-sky-700",
  }[tone];
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", t)}>{children}</span>;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-2xl border border-neutral-200/80 bg-white", className)}>{children}</div>;
}

export function SectionTitle({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-bold text-neutral-900">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-neutral-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-14 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-neutral-100">
        <Icon className="size-6 text-neutral-500" />
      </div>
      <p className="mt-4 font-semibold text-neutral-900">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-neutral-500">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-lg bg-neutral-200/70", className)} />;
}

export function Stat({ label, value, hint, icon: Icon, tone = "neutral" }: { label: string; value: ReactNode; hint?: ReactNode; icon: LucideIcon; tone?: "neutral" | "amber" | "rose" | "violet" }) {
  const iconTone = { neutral: "bg-neutral-100 text-neutral-600", amber: "bg-amber-50 text-amber-700", rose: "bg-rose-50 text-rose-600", violet: "bg-violet-50 text-violet-700" }[tone];
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-medium text-neutral-500">{label}</p>
        <span className={cx("grid size-8 place-items-center rounded-lg", iconTone)}>
          <Icon className="size-4" />
        </span>
      </div>
      <p className="mt-2 font-display text-2xl font-bold tabular-nums text-neutral-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-500">{hint}</p>}
    </Card>
  );
}

export function Stars({ rating, reviews }: { rating: number; reviews: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-neutral-500">
      <Star className="size-3.5 fill-amber-400 text-amber-400" />
      <span className="font-medium text-neutral-700">{rating.toFixed(1)}</span>
      <span>({reviews})</span>
    </span>
  );
}

/** Input style without a width, for controls that size themselves. */
export const inputBase =
  "rounded-xl border-0 bg-white px-3 text-sm text-neutral-900 ring-1 ring-inset ring-neutral-200 placeholder:text-neutral-400 focus:ring-2 focus:ring-violet-500 focus:outline-none";
export const inputClass = `${inputBase} h-10 w-full`;
