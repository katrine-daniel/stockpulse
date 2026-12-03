import { useEffect, useRef, useState, type ReactNode } from "react";
import { FlaskConical, Info, LayoutDashboard, MapPin, PackageCheck, RotateCcw, Search } from "lucide-react";
import { useDemo } from "../state/DemoStore.tsx";
import { href } from "../lib/router.ts";
import { cx } from "../lib/format.ts";
import { Button } from "./ui.tsx";
import { useToast } from "./Toast.tsx";

const NAV = [
  { key: "shop", path: "", label: "Shop", icon: Search },
  { key: "stores", path: "stores", label: "Stores", icon: MapPin },
  { key: "pickups", path: "pickups", label: "Pickups", icon: PackageCheck },
  { key: "retailer", path: "retailer", label: "Retailer", icon: LayoutDashboard },
  { key: "simulator", path: "simulator", label: "Simulator", icon: FlaskConical },
  { key: "about", path: "about", label: "How it works", icon: Info },
] as const;

export function Logo() {
  return (
    <a href={href()} className="flex items-center gap-2 rounded-md" aria-label="StockPulse home">
      <span className="grid size-8 place-items-center rounded-lg bg-brand-700">
        <svg viewBox="0 0 24 24" className="size-[18px] text-teal-400" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 13h4l2.5-6 4 11 2.5-5H21" />
        </svg>
      </span>
      <span className="font-display text-[17px] font-extrabold tracking-tight text-slate-900">StockPulse</span>
    </a>
  );
}

function ResetButton() {
  const { reset, mode } = useDemo();
  const online = mode === "api";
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
      <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" aria-label="Reset demo data">
        <RotateCcw className="size-4" />
        <span className="hidden lg:inline">{online ? "Refresh" : "Reset"}</span>
      </Button>
      {open && (
        <div role="dialog" aria-label="Reset demo data" className="absolute right-0 top-10 z-40 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
          <p className="text-sm font-semibold text-slate-900">{online ? "Reload data from the server?" : "Reset all demo data?"}</p>
          <p className="mt-1 text-sm text-slate-500">{online ? "Fetches the latest stock, reservations and alerts. Server data is shared and isn't wiped from here; use npm run db:seed on the server to reset it." : "Stock levels, orders, pickups and alerts go back to how they started."}</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              onClick={() => {
                void reset();
                setOpen(false);
                toast(online ? { tone: "success", title: "Reloading from the server" } : { tone: "success", title: "Demo data reset", body: "Everything is back to the starting state." });
              }}
            >
              {online ? "Reload" : "Reset data"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Layout({ active, children }: { active: string; children: ReactNode }) {
  const { data, mode, live, apiError, retry } = useDemo();
  const reconnecting = mode === "api" && !live;
  const pickups = data.orders.filter((o) => o.mine && (o.status === "Reserved" || o.status === "Ready")).length;

  const badge = (key: string) =>
    key === "pickups" && pickups > 0 ? (
      <span className="grid min-w-4 place-items-center rounded-full bg-teal-600 px-1 text-[10px] leading-4 font-semibold text-white">{pickups}</span>
    ) : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-15 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <Logo />
          <nav className="hidden h-full items-stretch gap-1 lg:flex" aria-label="Main">
            {NAV.map(({ key, path, label }) => (
              <a
                key={key}
                href={href(path)}
                aria-current={active === key ? "page" : undefined}
                className={cx(
                  "relative inline-flex items-center gap-1.5 px-3 text-sm font-medium transition-colors",
                  active === key
                    ? "text-brand-800 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand-700"
                    : "text-slate-500 hover:text-slate-900",
                )}
              >
                {label}
                {badge(key)}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600"
              title={mode === "api" ? "Connected to the StockPulse API. Stores, products and stock are sample demo data stored in the server database." : "Offline demo: sample data stored only in this browser."}
            >
              <span className={cx("size-1.5 rounded-full", reconnecting ? "animate-pulse bg-amber-500" : mode === "api" ? "bg-teal-500" : mode === "connecting" ? "animate-pulse bg-slate-400" : "bg-amber-500")} />
              {reconnecting ? "Reconnecting…" : mode === "api" ? "Live API · sample data" : mode === "connecting" ? "Connecting…" : "Offline demo"}
            </span>
            <ResetButton />
          </div>
        </div>
      </header>

      {mode === "offline" && apiError && (
        <div className="border-b border-amber-200 bg-amber-50">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm text-amber-900 sm:px-6">
            <span><strong className="font-semibold">Offline demo.</strong> {apiError === "You chose the offline demo." ? "You switched to local sample data." : "The StockPulse API isn't reachable right now, so you're seeing local sample data."} Changes are saved in this browser only.</span>
            <button onClick={retry} className="font-semibold underline underline-offset-2 hover:text-amber-950">Try the API again</button>
          </div>
        </div>
      )}
      <main className="flex-1 pb-20 lg:pb-0">{children}</main>

      <footer className="hidden border-t border-slate-200 bg-white lg:block">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-5 text-sm text-slate-500">
          <p>StockPulse · fictional Gurgaon stores and data, stored in your browser</p>
          <a className="font-medium text-slate-700 hover:text-brand-700" href="https://github.com/katrine-daniel/stockpulse" target="_blank" rel="noreferrer">
            Source on GitHub
          </a>
        </div>
      </footer>

      {/* Mobile: thumb-friendly bottom tab bar. */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="Main mobile"
      >
        {NAV.map(({ key, path, label, icon: Icon }) => (
          <a
            key={key}
            href={href(path)}
            aria-current={active === key ? "page" : undefined}
            className={cx("relative flex h-15 flex-col items-center justify-center gap-0.5 text-[11px] font-medium", active === key ? "text-brand-800" : "text-slate-500")}
          >
            <span className="relative">
              <Icon className="size-5" strokeWidth={active === key ? 2.25 : 1.75} />
              <span className="absolute -right-2.5 -top-1.5">{badge(key)}</span>
            </span>
            <span className="truncate">{key === "about" ? "About" : label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

export function PageHeader({ eyebrow, title, sub, action }: { eyebrow?: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">{eyebrow}</p>}
        <h1 className="mt-1 text-2xl font-bold sm:text-[28px]">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl text-[15px] text-slate-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}
