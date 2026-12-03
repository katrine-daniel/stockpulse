import { useEffect, useMemo, useState } from "react";
import { FastForward, Pause, Play, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { PRODUCTS, productById } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { impact, simulate, type EventKind, type Impact, type Mode, type SimParams, type Snap } from "../lib/simulator.ts";
import { cx, inr } from "../lib/format.ts";
import { PageHeader } from "../components/Layout.tsx";
import { Button, Card, ProductImage, SampleBadge, Segmented, inputClass } from "../components/ui.tsx";

const SPEEDS = { slow: 600, normal: 250, fast: 70 } as const;
const AREAS = STORES.map((s) => s.area);

const KIND_DOT: Record<EventKind, string> = {
  bought: "bg-teal-500", redirected: "bg-brand-500", retried: "bg-amber-400", wasted: "bg-rose-500", informed: "bg-slate-400",
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Before/after for one metric, drawn to the same scale so the gap is honest. */
function CompareBar({ label, before, after, max, format, better }: { label: string; before: number; after: number; max: number; format: (n: number) => string; better: "higher" | "lower" }) {
  const w = (v: number) => `${max > 0 ? Math.max(0.5, (v / max) * 100) : 0.5}%`;
  const improved = better === "higher" ? after > before : after < before;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        {before !== after && <span className={cx("text-xs font-medium", improved ? "text-teal-700" : "text-rose-600")}>{improved ? "Better" : "Worse"} with StockPulse</span>}
      </div>
      <div className="mt-2 space-y-1.5">
        {([["Without", before, "bg-slate-400"], ["With", after, "bg-teal-500"]] as const).map(([name, v, tone]) => (
          <div key={name} className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-3 text-xs">
            <span className="text-slate-500">{name}</span>
            <div className="h-3 rounded-sm bg-slate-100"><div className={cx("h-3 rounded-sm transition-[width] duration-300", tone)} style={{ width: w(v) }} /></div>
            <span className="text-right font-semibold tabular-nums text-slate-800">{format(v)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Lane({ mode, snaps, t, params, total }: { mode: Mode; snaps: Snap[]; t: number; params: SimParams; total: number }) {
  const s = snaps[t];
  const recent = snaps.slice(Math.max(1, t - 2), t + 1).reverse();
  const good = mode === "with";
  return (
    <Card className="flex min-w-0 flex-col">
      <div className={cx("flex items-center gap-2 rounded-t-xl border-b px-5 py-3", good ? "border-teal-100 bg-teal-50/60" : "border-slate-100 bg-slate-50")}>
        {good ? <ShieldCheck className="size-4 text-teal-700" /> : <TriangleAlert className="size-4 text-amber-600" />}
        <h3 className="text-sm font-semibold">{good ? "With StockPulse" : "Without StockPulse"}</h3>
        <span className="ml-auto text-xs text-slate-500">{good ? "Live shelf counts" : "App shows last night's count"}</span>
      </div>
      <div className="space-y-2.5 px-5 py-4">
        {s.stocks.map((q, i) => (
          <div key={i} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm">
            <span className="truncate text-slate-600">{AREAS[i]}</span>
            <div className="h-2.5 rounded-sm bg-slate-100">
              <div className={cx("h-2.5 rounded-sm transition-[width] duration-300", q === 0 ? "bg-transparent" : q / Math.max(1, params.stock) <= 0.3 ? "bg-amber-400" : "bg-teal-500")} style={{ width: `${params.stock ? (q / params.stock) * 100 : 0}%` }} />
            </div>
            <span className={cx("text-right tabular-nums", q === 0 ? "font-medium text-rose-600" : "text-slate-700")}>{q}</span>
          </div>
        ))}
      </div>
      <div className="mt-auto min-h-[5.5rem] border-t border-slate-100 px-5 py-3">
        {t === 0 ? (
          <p className="text-sm text-slate-400">Press Run to send {total} shoppers.</p>
        ) : (
          <ul className="space-y-1.5">
            {recent.map((r, i) =>
              r.event ? (
                <li key={t - i} className={cx("flex items-start gap-2 text-sm", i === 0 ? "text-slate-800" : "text-slate-400")}>
                  <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", KIND_DOT[r.event.kind], i > 0 && "opacity-50")} />
                  <span className="min-w-0"><span className="font-medium">{r.event.who}</span> {r.event.text}</span>
                </li>
              ) : null,
            )}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** Two lines over the run, one per scenario. The x axis is the whole crowd so the chart doesn't rescale. */
function RunChart({ a, b, t, n, label }: { a: number[]; b: number[]; t: number; n: number; label: string }) {
  const W = 640, H = 190, L = 40, R = 10, T = 10, B = 24;
  const top = Math.max(4, ...a, ...b);
  const nice = Math.ceil(top / 4) * 4;
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, n);
  const y = (v: number) => T + (H - T - B) * (1 - v / nice);
  const path = (s: number[]) => s.slice(0, t + 1).map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${label} over the run, with and without StockPulse`}>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={y(nice * f)} y2={y(nice * f)} className="stroke-slate-200" strokeDasharray={f ? "3 4" : undefined} />
          <text x={L - 6} y={y(nice * f) + 4} textAnchor="end" className="fill-slate-400 text-[11px] tabular-nums">{Math.round(nice * f)}</text>
        </g>
      ))}
      <text x={L} y={H - 4} className="fill-slate-400 text-[11px]">Shopper 1</text>
      <text x={W - R} y={H - 4} textAnchor="end" className="fill-slate-400 text-[11px]">Shopper {n}</text>
      <path d={path(a)} fill="none" className="stroke-slate-500" strokeWidth={2.25} strokeLinejoin="round" />
      <path d={path(b)} fill="none" className="stroke-teal-500" strokeWidth={2.25} strokeLinejoin="round" />
      {t > 0 && (
        <>
          <circle cx={x(t)} cy={y(a[t])} r={3.5} className="fill-slate-500" />
          <circle cx={x(t)} cy={y(b[t])} r={3.5} className="fill-teal-500" />
        </>
      )}
    </svg>
  );
}

function Slider({ id, label, value, min, max, onChange, suffix }: { id: string; label: string; value: number; min: number; max: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <div>
      <label htmlFor={id} className="flex justify-between text-sm font-medium text-slate-700">
        {label} <span className="tabular-nums text-slate-900">{value}{suffix}</span>
      </label>
      <input id={id} type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 h-6 w-full accent-teal-600" />
    </div>
  );
}

type RunMetric = "missed" | "served" | "wasted";

export function Simulator() {
  const [productId, setProductId] = useState("p21");
  const [inputs, setInputs] = useState({ stores: 3, stock: 15, customers: 40, demand: 1 });
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>("normal");
  const [t, setT] = useState(0);
  const [running, setRunning] = useState(false);
  const [metric, setMetric] = useState<RunMetric>("missed");

  const product = productById(productId)!;
  const params: SimParams = { ...inputs, price: product.price };
  const sim = useMemo(() => simulate(params, AREAS), [inputs.stores, inputs.stock, inputs.customers, inputs.demand, product.price]);
  const n = inputs.customers;
  const done = t >= n;
  const shown = t === 0 ? n : t; // before running, preview the full result
  const w: Impact = impact(sim.without[shown], shown, params);
  const s: Impact = impact(sim.with[shown], shown, params);
  const supply = inputs.stores * inputs.stock;
  const demandUnits = n * inputs.demand;

  const set = (patch: Partial<typeof inputs>) => {
    setRunning(false);
    setT(0);
    setInputs((p) => ({ ...p, ...patch }));
  };

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setT((x) => Math.min(n, x + 1)), SPEEDS[speed]);
    return () => clearInterval(id);
  }, [running, speed, n]);

  useEffect(() => {
    if (done) setRunning(false);
  }, [done]);

  const rows: { label: string; a: string; b: string; diff: string; good: boolean | null }[] = [
    { label: "Fulfilment rate", a: pct(w.fulfilment), b: pct(s.fulfilment), diff: `${s.fulfilment >= w.fulfilment ? "+" : ""}${Math.round((s.fulfilment - w.fulfilment) * 100)} pts`, good: s.fulfilment === w.fulfilment ? null : s.fulfilment > w.fulfilment },
    { label: "Missed customers", a: String(w.missed), b: String(s.missed), diff: `${s.missed - w.missed >= 0 ? "+" : ""}${s.missed - w.missed}`, good: s.missed === w.missed ? null : s.missed < w.missed },
    { label: "Lost sales (units)", a: String(w.lostUnits), b: String(s.lostUnits), diff: `${s.lostUnits - w.lostUnits >= 0 ? "+" : ""}${s.lostUnits - w.lostUnits}`, good: s.lostUnits === w.lostUnits ? null : s.lostUnits < w.lostUnits },
    { label: "Revenue lost", a: inr(w.lostRevenue), b: inr(s.lostRevenue), diff: `${s.lostRevenue - w.lostRevenue > 0 ? "+" : s.lostRevenue < w.lostRevenue ? "−" : ""}${inr(Math.abs(s.lostRevenue - w.lostRevenue))}`, good: s.lostRevenue === w.lostRevenue ? null : s.lostRevenue < w.lostRevenue },
    { label: "Wasted store visits", a: String(w.wastedVisits), b: String(s.wastedVisits), diff: `${s.wastedVisits - w.wastedVisits >= 0 ? "+" : ""}${s.wastedVisits - w.wastedVisits}`, good: s.wastedVisits === w.wastedVisits ? null : s.wastedVisits < w.wastedVisits },
  ];

  const series = (mode: Mode) => sim[mode].map((x) => x[metric]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <PageHeader
        eyebrow="Stockout impact simulator"
        title="How much does an empty shelf cost?"
        sub="Set the stock and the demand. The same crowd shops twice: once trusting last night's stock count, once with live counts. Every number below is calculated from your inputs."
        action={<SampleBadge>Simulation · not real sales</SampleBadge>}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card className="h-fit p-5 lg:sticky lg:top-20">
          <div className="flex items-center gap-3">
            <ProductImage product={product} size="sm" />
            <select id="sim-product" aria-label="Product" className={inputClass} value={productId} onChange={(e) => { setProductId(e.target.value); setT(0); setRunning(false); }}>
              {PRODUCTS.map((p) => <option key={p.id} value={p.id}>{p.name} · {inr(p.price)}</option>)}
            </select>
          </div>
          <div className="mt-5 space-y-4">
            <Slider id="sim-stores" label="Stores" value={inputs.stores} min={1} max={5} onChange={(v) => set({ stores: v })} />
            <Slider id="sim-stock" label="Inventory per store" value={inputs.stock} min={0} max={40} onChange={(v) => set({ stock: v })} suffix=" units" />
            <Slider id="sim-customers" label="Customer demand" value={inputs.customers} min={10} max={100} onChange={(v) => set({ customers: v })} suffix=" shoppers" />
            <Slider id="sim-demand" label="Units per shopper" value={inputs.demand} min={1} max={3} onChange={(v) => set({ demand: v })} />
            <div className={cx("rounded-lg border px-3 py-2 text-xs", demandUnits > supply ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-600")}>
              Demand <strong className="tabular-nums">{demandUnits}</strong> units vs <strong className="tabular-nums">{supply}</strong> on shelves.
              {demandUnits > supply ? " Not everyone can be served." : " Enough stock overall, if it's in the right place."}
            </div>
            <div>
              <p className="text-sm font-medium text-slate-700">Speed</p>
              <div className="mt-1.5"><Segmented label="Speed" value={speed} onChange={setSpeed} options={[{ value: "slow", label: "Slow" }, { value: "normal", label: "Normal" }, { value: "fast", label: "Fast" }]} /></div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4">
            {running ? (
              <Button onClick={() => setRunning(false)}><Pause className="size-4" /> Pause</Button>
            ) : (
              <Button onClick={() => { if (done) setT(0); setRunning(true); }}><Play className="size-4" /> {done ? "Replay" : t ? "Resume" : "Run"}</Button>
            )}
            <Button variant="secondary" onClick={() => { setRunning(false); setT(n); }} disabled={done}><FastForward className="size-4" /> Skip to end</Button>
            <Button variant="ghost" className="col-span-2" onClick={() => { setRunning(false); setT(0); }} disabled={t === 0}><RotateCcw className="size-4" /> Reset run</Button>
          </div>
        </Card>

        <div className="min-w-0 space-y-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold">Impact {t === 0 ? "(full run preview)" : done ? "" : `after ${t} of ${n} shoppers`}</h2>
                <p className="text-sm text-slate-500">{product.name} at {inr(product.price)} · {inputs.stores} {inputs.stores === 1 ? "store" : "stores"} × {inputs.stock} units</p>
              </div>
              <div className="h-1.5 w-40 rounded-full bg-slate-100" aria-label={`${t} of ${n} shoppers`}>
                <div className="h-1.5 rounded-full bg-brand-700 transition-[width] duration-200" style={{ width: `${(t / n) * 100}%` }} />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5 font-medium" />
                    <th className="px-3 py-2.5 text-right font-medium">Without</th>
                    <th className="px-3 py-2.5 text-right font-medium text-teal-700">With StockPulse</th>
                    <th className="px-5 py-2.5 text-right font-medium">Difference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.label}>
                      <td className="px-5 py-2.5 text-slate-700">{r.label}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{r.a}</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{r.b}</td>
                      <td className={cx("px-5 py-2.5 text-right font-medium tabular-nums", r.good === null ? "text-slate-400" : r.good ? "text-teal-700" : "text-rose-600")}>{r.good === null ? "–" : r.diff}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-sm text-slate-600">
              {w.missed === s.missed && w.wastedVisits === 0
                ? "With this setup every shopper is served either way. Lower the inventory or raise demand to see a stockout."
                : <>Live counts recover <strong className="text-slate-900">{inr(Math.max(0, w.lostRevenue - s.lostRevenue))}</strong> in sales and save <strong className="text-slate-900">{w.wastedVisits - s.wastedVisits}</strong> wasted trips.{w.strandedUnits > 0 && <> Without them, <strong className="text-slate-900">{w.strandedUnits}</strong> units sat unsold at other stores while shoppers left empty-handed.</>}</>}
            </p>
          </Card>

          <Card className="p-5">
            <h2 className="text-base font-semibold">Before and after</h2>
            <div className="mt-4 grid gap-6 md:grid-cols-3">
              <CompareBar label="Fulfilment rate" before={w.fulfilment} after={s.fulfilment} max={1} format={pct} better="higher" />
              <CompareBar label="Missed customers" before={w.missed} after={s.missed} max={Math.max(1, w.missed, s.missed)} format={String} better="lower" />
              <CompareBar label="Revenue lost" before={w.lostRevenue} after={s.lostRevenue} max={Math.max(1, w.lostRevenue, s.lostRevenue)} format={inr} better="lower" />
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Lane mode="without" snaps={sim.without} t={t} params={params} total={n} />
            <Lane mode="with" snaps={sim.with} t={t} params={params} total={n} />
          </div>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Over the run</h2>
                <div className="mt-1 flex gap-4 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-slate-500" />Without StockPulse</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-teal-500" />With StockPulse</span>
                </div>
              </div>
              <Segmented label="Chart metric" value={metric} onChange={setMetric} options={[{ value: "missed", label: "Missed" }, { value: "served", label: "Served" }, { value: "wasted", label: "Wasted trips" }]} />
            </div>
            <div className="mt-4">
              {t === 0 ? <p className="py-12 text-center text-sm text-slate-500">Press Run to watch both scenarios play out shopper by shopper.</p> : <RunChart a={series("without")} b={series("with")} t={t} n={n} label={metric} />}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
