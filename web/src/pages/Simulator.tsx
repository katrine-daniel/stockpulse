import { useEffect, useMemo, useState } from "react";
import { FastForward, Pause, Play, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { PRODUCTS, productById } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { rng } from "../data/seed.ts";
import { cx } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { Button, Card, ProductImage, Segmented, inputClass } from "../components/ui.tsx";

type Mode = "without" | "with";
type EventKind = "bought" | "redirected" | "wasted" | "retried" | "lost" | "informed";

interface Params { stores: number; stock: number; shoppers: number; demand: number }

/** State of one scenario after a given number of shoppers. */
interface Snap {
  stocks: number[];
  purchases: number;
  wasted: number;
  lost: number;
  event?: { text: string; kind: EventKind };
}

const NAMES = ["Aanya", "Rahul", "Simran", "Kunal", "Neha", "Vihaan", "Pooja", "Aditya", "Mehak", "Sahil", "Ritika", "Karan", "Divya", "Yash", "Isha", "Manav", "Tanvi", "Arnav", "Riya", "Om"];
const PREFERENCE = [0.34, 0.24, 0.18, 0.14, 0.1]; // the first store is the busiest
const SPEEDS = { slow: 700, normal: 300, fast: 90 } as const;

/**
 * Runs the same crowd through both scenarios, so the only difference is what shoppers can see.
 * Without StockPulse they trust last night's count: they travel to their usual store, and if the
 * shelf is empty half of them try one more store. With StockPulse they see live counts and go
 * straight to a store that has it, or stay home if none does.
 */
function simulate(p: Params): Record<Mode, Snap[]> {
  const rand = rng(p.stores * 1009 + p.stock * 37 + p.shoppers * 7 + p.demand);
  const weights = PREFERENCE.slice(0, p.stores);
  const total = weights.reduce((a, b) => a + b, 0);
  const crowd = Array.from({ length: p.shoppers }, (_, i) => {
    let r = rand() * total, pref = 0;
    while (pref < p.stores - 1 && r > weights[pref]) r -= weights[pref++];
    return { name: NAMES[i % NAMES.length], pref, retries: rand() < 0.5 };
  });
  const area = (i: number) => STORES[i].area;
  const d = p.demand;

  const run = (mode: Mode): Snap[] => {
    let s: Snap = { stocks: Array(p.stores).fill(p.stock), purchases: 0, wasted: 0, lost: 0 };
    const out = [s];
    for (const c of crowd) {
      const stocks = [...s.stocks];
      let { purchases, wasted, lost } = s;
      let event: Snap["event"];
      if (stocks[c.pref] >= d) {
        stocks[c.pref] -= d;
        purchases++;
        event = { kind: "bought", text: `${c.name} bought ${d} at ${area(c.pref)}` };
      } else if (mode === "with") {
        const alt = [...Array(p.stores).keys()].map((k) => (c.pref + k) % p.stores).find((k) => stocks[k] >= d);
        if (alt !== undefined) {
          stocks[alt] -= d;
          purchases++;
          event = { kind: "redirected", text: `${c.name} saw ${area(c.pref)} was empty and went to ${area(alt)} instead` };
        } else {
          lost++;
          event = { kind: "informed", text: `${c.name} saw it's sold out everywhere and stayed home` };
        }
      } else {
        wasted++;
        const next = (c.pref + 1) % p.stores;
        if (c.retries && p.stores > 1) {
          if (stocks[next] >= d) {
            stocks[next] -= d;
            purchases++;
            event = { kind: "retried", text: `${c.name} found ${area(c.pref)} empty, then drove to ${area(next)} and got it` };
          } else {
            wasted++;
            lost++;
            event = { kind: "wasted", text: `${c.name} found ${area(c.pref)} and ${area(next)} both empty` };
          }
        } else {
          lost++;
          event = { kind: "wasted", text: `${c.name} drove to ${area(c.pref)}. The app said in stock; the shelf was empty` };
        }
      }
      s = { stocks, purchases, wasted, lost, event };
      out.push(s);
    }
    return out;
  };
  return { without: run("without"), with: run("with") };
}

const KIND_DOT: Record<EventKind, string> = {
  bought: "bg-teal-500", redirected: "bg-brand-600", retried: "bg-amber-400", wasted: "bg-rose-500", lost: "bg-rose-500", informed: "bg-slate-400",
};

function Lane({ mode, snaps, t, params, shoppers }: { mode: Mode; snaps: Snap[]; t: number; params: Params; shoppers: number }) {
  const s = snaps[t];
  const done = Math.max(1, t);
  const stockoutRate = t ? Math.round((s.lost / done) * 100) : 0;
  const available = s.stocks.filter((x) => x >= params.demand).length;
  const recent = snaps.slice(Math.max(1, t - 3), t + 1).reverse();
  const good = mode === "with";

  return (
    <Card className="flex min-w-0 flex-col">
      <div className={cx("flex items-center gap-2 rounded-t-xl border-b px-5 py-3", good ? "border-brand-100 bg-brand-50" : "border-slate-100 bg-slate-50")}>
        {good ? <ShieldCheck className="size-4 text-brand-700" /> : <TriangleAlert className="size-4 text-amber-600" />}
        <h2 className="text-sm font-bold">{good ? "With StockPulse" : "Without StockPulse"}</h2>
        <span className="ml-auto text-xs text-slate-500">{good ? "Live counts" : "App shows last night's count"}</span>
      </div>

      <dl className="grid grid-cols-2 gap-px bg-slate-100 sm:grid-cols-4 [&>div]:bg-white">
        <Metric label="Purchases" value={s.purchases} tone="teal" />
        <Metric label="Wasted visits" value={s.wasted} tone={s.wasted ? "rose" : "neutral"} />
        <Metric label="Stockout rate" value={`${stockoutRate}%`} tone={stockoutRate > 25 ? "rose" : "neutral"} />
        <Metric label="Stores with stock" value={`${available}/${params.stores}`} tone="neutral" />
      </dl>

      <div className="space-y-2.5 px-5 py-4">
        {s.stocks.map((q, i) => {
          const pct = params.stock ? (q / params.stock) * 100 : 0;
          return (
            <div key={i} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm">
              <span className="truncate text-slate-600">{STORES[i].area}</span>
              <div className="h-2.5 rounded-sm bg-slate-100">
                <div
                  className={cx("h-2.5 rounded-sm transition-[width] duration-300", q === 0 ? "bg-transparent" : pct <= 30 ? "bg-amber-400" : "bg-teal-500")}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className={cx("text-right tabular-nums", q === 0 ? "font-medium text-rose-600" : "text-slate-700")}>{q}</span>
            </div>
          );
        })}
      </div>

      <div className="mt-auto border-t border-slate-100 px-5 py-3">
        {t === 0 ? (
          <p className="text-sm text-slate-400">Waiting for the first of {shoppers} shoppers…</p>
        ) : (
          <ul className="space-y-1.5">
            {recent.map((r, i) =>
              r.event ? (
                <li key={t - i} className={cx("flex items-start gap-2 text-sm", i === 0 ? "text-slate-800" : "text-slate-400")}>
                  <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", KIND_DOT[r.event.kind], i > 0 && "opacity-50")} />
                  <span className="min-w-0">{r.event.text}</span>
                </li>
              ) : null,
            )}
          </ul>
        )}
      </div>
    </Card>
  );
}

function Metric({ label, value, tone }: { label: string; value: string | number; tone: "teal" | "rose" | "neutral" }) {
  return (
    <div className="px-5 py-3">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={cx("mt-0.5 font-display text-xl font-bold tabular-nums", tone === "teal" ? "text-teal-700" : tone === "rose" ? "text-rose-600" : "text-slate-900")}>{value}</dd>
    </div>
  );
}

/** Two lines over the run: one per scenario. The x axis is the whole crowd so the chart doesn't rescale. */
function CompareChart({ a, b, t, n, label }: { a: number[]; b: number[]; t: number; n: number; label: string }) {
  const W = 640, H = 200, L = 34, R = 10, T = 10, B = 26;
  const max = Math.max(4, ...a, ...b);
  const top = Math.ceil(max / 4) * 4;
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, n);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const path = (s: number[]) => s.slice(0, t + 1).map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const ticks = [0, top / 4, top / 2, (3 * top) / 4, top];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${label} over the run, with and without StockPulse`}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-slate-200" strokeDasharray={v ? "3 4" : undefined} />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" className="fill-slate-400 text-[11px] tabular-nums">{v}</text>
        </g>
      ))}
      <text x={L} y={H - 6} className="fill-slate-400 text-[11px]">First shopper</text>
      <text x={W - R} y={H - 6} textAnchor="end" className="fill-slate-400 text-[11px]">Shopper {n}</text>
      <path d={path(a)} fill="none" className="stroke-rose-500" strokeWidth={2.25} strokeLinejoin="round" />
      <path d={path(b)} fill="none" className="stroke-brand-700" strokeWidth={2.25} strokeLinejoin="round" />
      {t > 0 && (
        <>
          <circle cx={x(t)} cy={y(a[t])} r={3.5} className="fill-rose-500" />
          <circle cx={x(t)} cy={y(b[t])} r={3.5} className="fill-brand-700" />
        </>
      )}
    </svg>
  );
}

function Slider({ id, label, value, min, max, onChange, disabled, hint }: { id: string; label: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className="flex justify-between text-sm font-medium text-slate-700">
        {label} <span className="tabular-nums text-brand-700">{value}</span>
      </label>
      <input id={id} type="range" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 h-6 w-full accent-brand-700" />
      {hint && <p className="text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

type ChartMetric = "wasted" | "purchases" | "lost";

export function Simulator() {
  const [productId, setProductId] = useState("p13");
  const [params, setParams] = useState<Params>({ stores: 3, stock: 12, shoppers: 36, demand: 1 });
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>("normal");
  const [t, setT] = useState(0);
  const [running, setRunning] = useState(false);
  const [metric, setMetric] = useState<ChartMetric>("wasted");

  const sim = useMemo(() => simulate(params), [params]);
  const n = params.shoppers;
  const done = t >= n;
  const product = productById(productId)!;

  const set = (patch: Partial<Params>) => {
    setRunning(false);
    setT(0);
    setParams((p) => ({ ...p, ...patch }));
  };

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setT((x) => Math.min(n, x + 1)), SPEEDS[speed]);
    return () => clearInterval(id);
  }, [running, speed, n]);

  useEffect(() => {
    if (done) setRunning(false);
  }, [done]);

  const series = (mode: Mode) => sim[mode].map((s) => s[metric]);
  const w = sim.without[t], s = sim.with[t];
  const totalUnits = params.stores * params.stock;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Simulator"
        title="What happens when the shelf runs out"
        sub="The same crowd shops twice: once trusting last night's stock count, once with live counts. Change the setup and watch the difference."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card className="h-fit p-5 lg:sticky lg:top-20">
          <div className="flex items-center gap-3">
            <ProductImage product={product} size="sm" />
            <select id="sim-product" aria-label="Product" className={inputClass} value={productId} onChange={(e) => setProductId(e.target.value)}>
              {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="mt-5 space-y-4">
            <Slider id="sim-stores" label="Stores" value={params.stores} min={1} max={5} onChange={(v) => set({ stores: v })} />
            <Slider id="sim-stock" label="Starting stock per store" value={params.stock} min={0} max={30} onChange={(v) => set({ stock: v })} />
            <Slider id="sim-shoppers" label="Shoppers" value={params.shoppers} min={10} max={80} onChange={(v) => set({ shoppers: v })} />
            <Slider id="sim-demand" label="Units each shopper wants" value={params.demand} min={1} max={3} onChange={(v) => set({ demand: v })}
              hint={`Demand ${n * params.demand} units vs ${totalUnits} on shelves`} />
            <div>
              <p className="text-sm font-medium text-slate-700">Speed</p>
              <div className="mt-1.5">
                <Segmented label="Speed" value={speed} onChange={setSpeed} options={[{ value: "slow", label: "Slow" }, { value: "normal", label: "Normal" }, { value: "fast", label: "Fast" }]} />
              </div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4">
            {running ? (
              <Button onClick={() => setRunning(false)}><Pause className="size-4" /> Pause</Button>
            ) : (
              <Button onClick={() => { if (done) setT(0); setRunning(true); }}>
                <Play className="size-4" /> {done ? "Replay" : t ? "Resume" : "Run"}
              </Button>
            )}
            <Button variant="secondary" onClick={() => { setRunning(false); setT(n); }} disabled={done}><FastForward className="size-4" /> Skip to end</Button>
            <Button variant="ghost" className="col-span-2" onClick={() => { setRunning(false); setT(0); }} disabled={t === 0}><RotateCcw className="size-4" /> Reset run</Button>
          </div>
          <p className="mt-3 text-xs text-slate-400">Sandbox only. It doesn't change the store data in the shopper app.</p>
        </Card>

        <div className="min-w-0 space-y-6">
          <div>
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-700">Shopper {t} of {n}</span>
              <span className="text-slate-500">{product.name} · {params.stores} {params.stores === 1 ? "store" : "stores"} · {params.stock} each</span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-200">
              <div className="h-1.5 rounded-full bg-brand-700 transition-[width] duration-200" style={{ width: `${(t / n) * 100}%` }} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Lane mode="without" snaps={sim.without} t={t} params={params} shoppers={n} />
            <Lane mode="with" snaps={sim.with} t={t} params={params} shoppers={n} />
          </div>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">Over the run</h2>
                <div className="mt-1 flex gap-4 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-rose-500" />Without StockPulse</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-brand-700" />With StockPulse</span>
                </div>
              </div>
              <Segmented
                label="Chart metric"
                value={metric}
                onChange={setMetric}
                options={[{ value: "wasted", label: "Wasted visits" }, { value: "purchases", label: "Purchases" }, { value: "lost", label: "Missed out" }]}
              />
            </div>
            <div className="mt-4"><CompareChart a={series("without")} b={series("with")} t={t} n={n} label={metric} /></div>
          </Card>

          {done && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-5">
              <p className="font-semibold text-teal-900">Same stock, same {n} shoppers</p>
              <p className="mt-1 text-sm text-teal-900/80">
                Live counts turned <strong>{w.wasted}</strong> wasted store {w.wasted === 1 ? "visit" : "visits"} into <strong>{s.wasted}</strong>
                {s.purchases > w.purchases && <>, and <strong>{s.purchases - w.purchases}</strong> more shoppers got the item because they were sent to a store that still had it</>}
                . {s.lost > 0 ? `${s.lost} shoppers still missed out, but they found out before leaving home.` : "Nobody left empty-handed."}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
