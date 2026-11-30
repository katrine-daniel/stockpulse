import { useEffect, useRef, useState, type ReactNode } from "react";
import { FlaskConical, LayoutDashboard, PackageCheck, RotateCcw, ShoppingBag, Sparkles } from "lucide-react";
import { useDemo } from "../state/DemoStore.tsx";
import { href } from "../lib/router.ts";
import { cx } from "../lib/format.ts";
import { Button } from "./ui.tsx";
import { useToast } from "./Toast.tsx";

const NAV = [
  { key: "shop", label: "Shop", icon: ShoppingBag },
  { key: "pickups", label: "My pickups", icon: PackageCheck },
  { key: "retailer", label: "Retailer", icon: LayoutDashboard },
  { key: "simulator", label: "Simulator", icon: FlaskConical },
] as const;

export function Logo() {
  return (
    <a href={href()} className="flex items-center gap-2.5 rounded-lg" aria-label="StockPulse home">
      <span className="grid size-8 place-items-center rounded-lg bg-violet-600 shadow-sm shadow-violet-600/30">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 13h4l2.5-6 4 11 2.5-5H21" />
        </svg>
      </span>
      <span className="font-display text-[17px] font-extrabold tracking-tight text-neutral-900">StockPulse</span>
    </a>
  );
}

function ResetButton() {
  const { reset } = useDemo();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="relative" ref={box}>
      <Button variant="secondary" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        <RotateCcw className="size-3.5" />
        <span className="hidden sm:inline">Reset demo</span>
      </Button>
      {open && (
        <div role="dialog" aria-label="Reset demo data" className="absolute right-0 top-10 z-40 w-72 rounded-xl border border-neutral-200 bg-white p-4 shadow-xl shadow-neutral-900/10">
          <p className="text-sm font-semibold text-neutral-900">Reset all demo data?</p>
          <p className="mt-1 text-sm text-neutral-500">Stock levels, orders, pickups and alerts go back to how they started.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              onClick={() => {
                reset();
                setOpen(false);
                toast({ tone: "success", title: "Demo data reset", body: "Everything is back to the starting state." });
              }}
            >
              Reset data
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Layout({ active, children }: { active: string; children: ReactNode }) {
  const { data } = useDemo();
  const pickups = data.orders.filter((o) => o.mine && (o.status === "Reserved" || o.status === "Ready")).length;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-neutral-200/80 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Logo />
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map(({ key, label, icon: Icon }) => (
              <a
                key={key}
                href={href(key)}
                aria-current={active === key ? "page" : undefined}
                className={cx(
                  "relative inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors",
                  active === key ? "bg-violet-50 text-violet-700" : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900",
                )}
              >
                <Icon className="size-4" />
                {label}
                {key === "pickups" && pickups > 0 && (
                  <span className="grid min-w-5 place-items-center rounded-full bg-violet-600 px-1.5 text-[11px] font-semibold text-white">{pickups}</span>
                )}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20"
              title="All data is fictional and stored only in this browser. No backend or API is used."
            >
              <Sparkles className="size-3.5" />
              Demo mode
            </span>
            <ResetButton />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-neutral-100 px-3 py-2 md:hidden" aria-label="Main mobile">
          {NAV.map(({ key, label, icon: Icon }) => (
            <a
              key={key}
              href={href(key)}
              aria-current={active === key ? "page" : undefined}
              className={cx(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium",
                active === key ? "bg-violet-50 text-violet-700" : "text-neutral-600",
              )}
            >
              <Icon className="size-4" />
              {label}
              {key === "pickups" && pickups > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-violet-600 px-1.5 text-[11px] font-semibold text-white">{pickups}</span>
              )}
            </a>
          ))}
        </nav>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-sm text-neutral-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>StockPulse · frontend demo with fictional Gurgaon stores. Data stays in your browser.</p>
          <a className="font-medium text-neutral-700 hover:text-violet-700" href="https://github.com/katrine-daniel/stockpulse" target="_blank" rel="noreferrer">
            View source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}

export function PageHeader({ eyebrow, title, sub, action }: { eyebrow?: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-semibold uppercase tracking-wider text-violet-700">{eyebrow}</p>}
        <h1 className="mt-1 text-2xl font-extrabold text-neutral-900 sm:text-3xl">{title}</h1>
        {sub && <p className="mt-1.5 max-w-2xl text-neutral-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}
