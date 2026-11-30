import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, CircleCheck, FastForward, Footprints, Pause, Play, RotateCcw, Route, ShieldCheck, Smartphone, TriangleAlert, Users } from "lucide-react";
import { PRODUCTS, productById } from "../data/products.ts";
import { STORES, storeById } from "../data/stores.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { availabilityFor, type StoreAvailability } from "../lib/availability.ts";
import { cx, km } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { Button, Card, ProductImage, SectionTitle, inputClass } from "../components/ui.tsx";

type Mode = "with" | "without";
type Outcome = "waiting" | "bought" | "redirected" | "informed" | "wasted" | "oversold";

interface Shopper {
  id: number;
  name: string;
  channel: "online" | "walk-in";
  qty: number;
  outcome: Outcome;
  note?: string;
}

interface LogLine { id: number; text: string; outcome: Outcome }

interface Result { mode: Mode; bought: number; turnedAway: number; wasted: number; oversold: number; shoppers: number; stock: number }

const NAMES = ["Aanya", "Rahul", "Simran", "Kunal", "Neha", "Vihaan", "Pooja", "Aditya", "Mehak", "Sahil", "Ritika", "Karan", "Divya", "Yash", "Isha", "Manav", "Tanvi", "Arnav", "Riya", "Om"];

const OUTCOME_STYLE: Record<Outcome, { dot: string; label: string }> = {
  waiting: { dot: "bg-neutral-100 text-neutral-400 ring-1 ring-inset ring-neutral-200", label: "Waiting" },
  bought: { dot: "bg-emerald-500 text-white", label: "Got it" },
  redirected: { dot: "bg-violet-500 text-white", label: "Sent to another store" },
  informed: { dot: "bg-sky-500 text-white", label: "Told before leaving" },
  wasted: { dot: "bg-amber-500 text-white", label: "Wasted trip" },
  oversold: { dot: "bg-rose-500 text-white", label: "Oversold, cancelled" },
};

const SPEEDS = { slow: 900, normal: 450, fast: 150 } as const;

function makeShoppers(n: number, qty: number): Shopper[] {
  return Array.from({ length: n }, (_, i) => ({
    id: i,
    name: NAMES[i % NAMES.length] + (i >= NAMES.length ? ` ${Math.floor(i / NAMES.length) + 1}` : ""),
    channel: i % 3 === 0 ? "online" : "walk-in",
    qty,
    outcome: "waiting",
  }));
}

export function Simulator() {
  const { data, locality } = useDemo();
  const [productId, setProductId] = useState("p13");
  const [storeId, setStoreId] = useState("s3");
  const [initial, setInitial] = useState(6);
  const [count, setCount] = useState(18);
  const [unitsEach, setUnitsEach] = useState(1);
  const [mode, setMode] = useState<Mode>("with");
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>("normal");

  const [shoppers, setShoppers] = useState<Shopper[]>(() => makeShoppers(18, 1));
  const [stock, setStock] = useState(6);
  const [cursor, setCursor] = useState(0);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);
  const [results, setResults] = useState<Partial<Record<Mode, Result>>>({});

  const product = productById(productId)!;
  const store = storeById(storeId);
  const done = cursor >= shoppers.length;
  const started = cursor > 0;

  // Other stores that really have this product, from the shared demo data.
  const alternatives = useMemo(
    () => availabilityFor(productId, data, locality).filter((a) => a.store.id !== storeId && a.qty > 0),
    [productId, storeId, data, locality],
  );

  const reset = (opts?: { initial?: number; count?: number; units?: number }) => {
    const fresh = makeShoppers(opts?.count ?? count, opts?.units ?? unitsEach);
    const start = opts?.initial ?? initial;
    setRunning(false);
    setShoppers(fresh);
    setStock(start);
    setCursor(0);
    setLog([]);
    live.current = { ...live.current, stock: start, cursor: 0, shoppers: fresh, log: [] };
  };

  // Latest values for the interval callback, which would otherwise see the state from when it started.
  const live = useRef({ stock, cursor, shoppers, log, mode, alternatives, area: store.area });
  live.current = { stock, cursor, shoppers, log, mode, alternatives, area: store.area };

  /** Advances `n` shoppers (Infinity = all remaining) and commits the result in one state update. */
  const advance = (n: number) => {
    let { stock: s, cursor: i, shoppers: list, log: lines } = live.current;
    const { mode: m, alternatives: alts, area } = live.current;
    list = [...list];
    for (let k = 0; k < n && i < list.length; k++, i++) {
      const r = decide(list[i], s, m, alts, area, i);
      s = r.stock;
      list[i] = { ...list[i], outcome: r.outcome, note: r.note };
      lines = [{ id: i, text: r.note, outcome: r.outcome }, ...lines].slice(0, 40);
    }
    live.current = { ...live.current, stock: s, cursor: i, shoppers: list, log: lines };
    setStock(s);
    setShoppers(list);
    setCursor(i);
    setLog(lines);
    return i < list.length;
  };

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (!advance(1)) setRunning(false);
    }, SPEEDS[speed]);
    return () => clearInterval(t);
  }, [running, speed]);

  // Record the result for the comparison table when a run finishes.
  const counts = useMemo(() => {
    const c = { bought: 0, redirected: 0, informed: 0, wasted: 0, oversold: 0 };
    for (const s of shoppers) if (s.outcome !== "waiting") c[s.outcome]++;
    return c;
  }, [shoppers]);

  useEffect(() => {
    if (!done || !started) return;
    setResults((r) => ({
      ...r,
      [mode]: { mode, bought: counts.bought, turnedAway: counts.redirected + counts.informed, wasted: counts.wasted, oversold: counts.oversold, shoppers: shoppers.length, stock: initial },
    }));
  }, [done, started]);

  const runAll = () => {
    setRunning(false);
    advance(Infinity);
  };

  const shownStock = mode === "with" ? stock : initial;
  const maxUnits = Math.max(initial, 1);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Simulator"
        title="What happens when the last units go"
        sub="A crowd of shoppers wants the same item. Compare a store that shows yesterday's stock count with one that shows the live count."
      />

      <div className="mt-6 grid gap-3 md:grid-cols-2">
        <button
          onClick={() => { setMode("without"); reset(); }}
          aria-pressed={mode === "without"}
          className={cx("flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors", mode === "without" ? "border-amber-300 bg-amber-50/60 ring-1 ring-amber-300" : "border-neutral-200 bg-white hover:bg-neutral-50")}
        >
          <TriangleAlert className={cx("mt-0.5 size-5 shrink-0", mode === "without" ? "text-amber-600" : "text-neutral-400")} />
          <div>
            <p className="font-semibold text-neutral-900">Without StockPulse</p>
            <p className="mt-0.5 text-sm text-neutral-600">The app shows last night's count. Shoppers keep coming after the shelf is empty.</p>
          </div>
        </button>
        <button
          onClick={() => { setMode("with"); reset(); }}
          aria-pressed={mode === "with"}
          className={cx("flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors", mode === "with" ? "border-violet-300 bg-violet-50/60 ring-1 ring-violet-300" : "border-neutral-200 bg-white hover:bg-neutral-50")}
        >
          <ShieldCheck className={cx("mt-0.5 size-5 shrink-0", mode === "with" ? "text-violet-600" : "text-neutral-400")} />
          <div>
            <p className="font-semibold text-neutral-900">With StockPulse</p>
            <p className="mt-0.5 text-sm text-neutral-600">Each purchase updates the live count. Once it hits zero, shoppers are told before they leave.</p>
          </div>
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card className="h-fit p-5">
          <SectionTitle title="Setup" />
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="sim-product" className="text-sm font-medium text-neutral-700">Product</label>
              <select id="sim-product" className={cx(inputClass, "mt-1.5")} value={productId} disabled={running}
                onChange={(e) => { setProductId(e.target.value); reset(); }}>
                {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="sim-store" className="text-sm font-medium text-neutral-700">Store</label>
              <select id="sim-store" className={cx(inputClass, "mt-1.5")} value={storeId} disabled={running}
                onChange={(e) => { setStoreId(e.target.value); reset(); }}>
                {STORES.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.area}</option>)}
              </select>
            </div>
            <Slider id="sim-stock" label="Starting stock" value={initial} min={0} max={30} disabled={running}
              onChange={(v) => { setInitial(v); reset({ initial: v }); }} />
            <Slider id="sim-shoppers" label="Shoppers" value={count} min={5} max={40} disabled={running}
              onChange={(v) => { setCount(v); reset({ count: v }); }} />
            <Slider id="sim-units" label="Units each shopper wants" value={unitsEach} min={1} max={3} disabled={running}
              onChange={(v) => { setUnitsEach(v); reset({ units: v }); }} />
            <div>
              <p className="text-sm font-medium text-neutral-700">Speed</p>
              <div className="mt-1.5 inline-flex rounded-xl bg-neutral-100 p-1" role="radiogroup" aria-label="Speed">
                {(Object.keys(SPEEDS) as (keyof typeof SPEEDS)[]).map((k) => (
                  <button key={k} role="radio" aria-checked={speed === k} onClick={() => setSpeed(k)}
                    className={cx("h-8 rounded-lg px-3 text-[13px] font-medium capitalize", speed === k ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500")}>
                    {k}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 border-t border-neutral-100 pt-4">
            {running ? (
              <Button onClick={() => setRunning(false)}><Pause className="size-4" /> Pause</Button>
            ) : (
              <Button onClick={() => { if (done) reset(); setRunning(true); }}>
                <Play className="size-4" /> {done ? "Run again" : started ? "Resume" : "Start"}
              </Button>
            )}
            <Button variant="secondary" onClick={runAll} disabled={done}><FastForward className="size-4" /> Skip to end</Button>
            <Button variant="ghost" className="col-span-2" onClick={() => reset()} disabled={!started && !running}><RotateCcw className="size-4" /> Reset run</Button>
          </div>
          <p className="mt-3 text-xs text-neutral-400">Sandbox only. It doesn't change the store data used by the shopper app.</p>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card className="p-5">
            <div className="flex flex-wrap items-center gap-4">
              <ProductImage product={product} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-neutral-900">{product.name}</p>
                <p className="text-sm text-neutral-500">{store.name} · {store.area}</p>
              </div>
              <div className="grid grid-cols-2 gap-6 text-right">
                <div>
                  <p className="text-xs text-neutral-500">On the shelf</p>
                  <p className={cx("font-display text-3xl font-bold tabular-nums", stock === 0 ? "text-rose-600" : "text-neutral-900")}>{stock}</p>
                </div>
                <div>
                  <p className="text-xs text-neutral-500">App shows</p>
                  <p className={cx("font-display text-3xl font-bold tabular-nums", mode === "without" && shownStock !== stock ? "text-amber-600" : "text-violet-700")}>{shownStock}</p>
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-1" aria-label={`${stock} of ${initial} units left`}>
              {Array.from({ length: maxUnits }, (_, i) => (
                <span key={i} className={cx("h-3 w-5 rounded-sm transition-colors duration-300", i < stock ? "bg-violet-500" : "bg-neutral-200")} />
              ))}
            </div>
            <p className={cx("mt-3 flex items-center gap-2 text-sm", mode === "with" ? "text-violet-700" : "text-amber-700")}>
              {mode === "with" ? <ShieldCheck className="size-4" /> : <TriangleAlert className="size-4" />}
              {mode === "with"
                ? "Live count: every purchase is subtracted in one step, so nobody can buy what isn't there."
                : `Stale count: the app was last synced at 9 PM yesterday and still says ${initial} in stock.`}
            </p>
          </Card>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric icon={CircleCheck} label="Got the item" value={counts.bought} tone="emerald" />
            <Metric icon={Smartphone} label="Told before leaving" value={counts.redirected + counts.informed} tone="violet" sub={counts.redirected ? `${counts.redirected} sent to another store` : undefined} />
            <Metric icon={Footprints} label="Wasted trips" value={counts.wasted} tone="amber" />
            <Metric icon={Ban} label="Oversold orders" value={counts.oversold} tone="rose" />
          </div>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionTitle title="Shoppers" sub={`${cursor} of ${shoppers.length} have tried · every third shopper orders online`} />
              <Users className="size-5 text-neutral-300" />
            </div>
            <ol className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-2">
              {shoppers.map((s, i) => (
                <li key={s.id} title={s.note ?? `${s.name} · ${s.channel}`}
                  className={cx("relative grid aspect-square place-items-center rounded-full text-[13px] font-semibold transition-all duration-300", OUTCOME_STYLE[s.outcome].dot, i === cursor && running && "ring-2 ring-violet-400 ring-offset-2")}>
                  {s.name[0]}
                  {s.channel === "online" && <Smartphone className="absolute -right-0.5 -top-0.5 size-3.5 rounded-full bg-white p-0.5 text-neutral-500 shadow-sm" />}
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-neutral-500">
              {(Object.keys(OUTCOME_STYLE) as Outcome[]).filter((o) => o !== "waiting").map((o) => (
                <span key={o} className="inline-flex items-center gap-1.5"><span className={cx("size-2.5 rounded-full", OUTCOME_STYLE[o].dot)} />{OUTCOME_STYLE[o].label}</span>
              ))}
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="p-5">
              <SectionTitle title="Event log" />
              {log.length === 0 ? (
                <p className="mt-6 text-center text-sm text-neutral-500">Press Start to send the first shopper.</p>
              ) : (
                <ul className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1 text-sm">
                  {log.map((l) => (
                    <li key={l.id} className="flex items-start gap-2">
                      <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", OUTCOME_STYLE[l.outcome].dot)} />
                      <span className="text-neutral-700">{l.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-5">
              <SectionTitle title="Compare the two" sub="Run both modes to fill in the table" />
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-neutral-500">
                    <th className="pb-2 font-medium" />
                    <th className="pb-2 text-right font-medium">Without</th>
                    <th className="pb-2 text-right font-medium text-violet-700">With StockPulse</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {([
                    ["Got the item", "bought"],
                    ["Told before leaving", "turnedAway"],
                    ["Wasted trips", "wasted"],
                    ["Oversold orders", "oversold"],
                  ] as const).map(([label, k]) => (
                    <tr key={k}>
                      <td className="py-2 text-neutral-600">{label}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{results.without ? results.without[k] : "–"}</td>
                      <td className="py-2 text-right font-semibold tabular-nums text-violet-700">{results.with ? results.with[k] : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {results.with && results.without ? (
                <p className="mt-4 rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
                  Same stock, same crowd. With live counts, <strong>{results.without.wasted + results.without.oversold}</strong> bad experiences
                  became <strong>{results.with.wasted + results.with.oversold}</strong>, and {results.with.turnedAway} shoppers found out before leaving home.
                </p>
              ) : (
                <p className="mt-4 text-sm text-neutral-500">
                  <Route className="mr-1 inline size-4 text-neutral-400" />
                  Finished: {results.without ? "Without ✓" : "Without –"} · {results.with ? "With ✓" : "With –"}
                </p>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One shopper's turn. With StockPulse the shopper sees the live count; without it they trust
 * last night's number, so after the shelf empties they either travel for nothing or place an
 * online order the store can't fill.
 */
function decide(sh: Shopper, stock: number, mode: Mode, alts: StoreAvailability[], area: string, i: number): { outcome: Outcome; note: string; stock: number } {
  if (stock >= sh.qty) {
    const left = stock - sh.qty;
    return { outcome: "bought", stock: left, note: `${sh.name} ${mode === "with" ? "reserved" : "bought"} ${sh.qty} (${left} left)` };
  }
  if (mode === "with") {
    const alt = alts.length ? alts[i % alts.length] : undefined;
    return alt
      ? { outcome: "redirected", stock, note: `${sh.name} saw it's sold out and was sent to ${alt.store.name} (${km(alt.distance)})` }
      : { outcome: "informed", stock, note: `${sh.name} saw it's sold out everywhere and set a back-in-stock alert` };
  }
  return sh.channel === "online"
    ? { outcome: "oversold", stock, note: `${sh.name}'s online order was accepted, then cancelled. The shelf was already empty` }
    : { outcome: "wasted", stock, note: `${sh.name} drove to ${area} because the app said "in stock". Shelf empty` };
}

function Slider({ id, label, value, min, max, onChange, disabled }: { id: string; label: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="flex justify-between text-sm font-medium text-neutral-700">
        {label} <span className="tabular-nums text-violet-700">{value}</span>
      </label>
      <input id={id} type="range" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 w-full accent-violet-600" />
    </div>
  );
}

function Metric({ icon: Icon, label, value, tone, sub }: { icon: typeof Ban; label: string; value: number; tone: "emerald" | "violet" | "amber" | "rose"; sub?: string }) {
  const t = { emerald: "text-emerald-600 bg-emerald-50", violet: "text-violet-600 bg-violet-50", amber: "text-amber-600 bg-amber-50", rose: "text-rose-600 bg-rose-50" }[tone];
  return (
    <Card className="p-4">
      <span className={cx("grid size-8 place-items-center rounded-lg", t)}><Icon className="size-4" /></span>
      <p className="mt-3 font-display text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-[13px] text-neutral-500">{label}</p>
      {sub && <p className="mt-0.5 text-xs text-neutral-400">{sub}</p>}
    </Card>
  );
}
