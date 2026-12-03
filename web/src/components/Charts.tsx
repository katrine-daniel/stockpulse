import { useState } from "react";
import { cx } from "../lib/format.ts";

/** Grouped bars: units sold vs units restocked per day. Hand-drawn SVG, scaled to the largest value. */
export function MovementChart({ days }: { days: { label: string; sold: number; restocked: number; revenue?: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = 220, padL = 36, padB = 28, padT = 12;
  const max = Math.max(10, ...days.flatMap((d) => [d.sold, d.restocked]));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const groupW = (W - padL) / days.length;
  const barW = Math.min(18, groupW / 3.2);
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Units sold and restocked per day, last 7 days">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="stroke-slate-200" strokeDasharray={t === 0 ? undefined : "3 4"} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-400 text-[11px] tabular-nums">{t}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const cxm = padL + groupW * i + groupW / 2;
          return (
            <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + groupW * i} y={padT} width={groupW} height={H - padT - padB} className={hover === i ? "fill-slate-100" : "fill-transparent"} />
              <rect x={cxm - barW - 2} y={y(d.sold)} width={barW} height={y(0) - y(d.sold)} rx={3} className="fill-brand-700" />
              <rect x={cxm + 2} y={y(d.restocked)} width={barW} height={y(0) - y(d.restocked)} rx={3} className="fill-teal-500" />
              <text x={cxm} y={H - 8} textAnchor="middle" className={cx("text-[11px]", i === days.length - 1 ? "fill-slate-800 font-semibold" : "fill-slate-500")}>
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
          style={{ left: `${((padL + groupW * hover + groupW / 2) / W) * 100}%`, transform: "translateX(-50%)" }}
        >
          <p className="font-semibold text-slate-900">{days[hover].label}</p>
          <p className="text-slate-600"><span className="mr-1 inline-block size-2 rounded-sm bg-brand-700" />Sold {days[hover].sold}</p>
          <p className="text-slate-600"><span className="mr-1 inline-block size-2 rounded-sm bg-teal-500" />Restocked {days[hover].restocked}</p>
          {days[hover].revenue !== undefined && <p className="mt-1 border-t border-slate-100 pt-1 text-slate-600">Sales ₹{Math.round(days[hover].revenue!).toLocaleString("en-IN")}</p>}
        </div>
      )}
      <div className="mt-2 flex gap-4 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand-700" />Units sold & reserved</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-teal-500" />Units restocked</span>
      </div>
    </div>
  );
}

function niceStep(max: number) {
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

/** Donut of stock health across every store × product slot. */
export function HealthDonut({ ok, low, out }: { ok: number; low: number; out: number }) {
  const total = ok + low + out || 1;
  const R = 52, C = 2 * Math.PI * R;
  const segs = [
    { v: ok, cls: "stroke-teal-500", fill: "fill-teal-500", label: "Healthy" },
    { v: low, cls: "stroke-amber-400", fill: "fill-amber-400", label: "Low" },
    { v: out, cls: "stroke-rose-500", fill: "fill-rose-500", label: "Out" },
  ];
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 140 140" className="size-36 shrink-0" role="img" aria-label={`Stock health: ${ok} healthy, ${low} low, ${out} out of stock`}>
        <circle cx="70" cy="70" r={R} fill="none" className="stroke-slate-100" strokeWidth="16" />
        <g transform="rotate(-90 70 70)">
        {segs.map((s) => {
          const len = (s.v / total) * C;
          const el = (
            <circle key={s.label} cx="70" cy="70" r={R} fill="none" className={s.cls} strokeWidth="16"
              strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-offset} />
          );
          offset += len;
          return el;
        })}
        </g>
        <text x="70" y="72" textAnchor="middle" className="fill-slate-900 font-display text-[22px] font-bold">
          {Math.round((ok / total) * 100)}%
        </text>
        <text x="70" y="89" textAnchor="middle" className="fill-slate-500 text-[10px]">
          healthy
        </text>
      </svg>
      <ul className="space-y-2 text-sm">
        {segs.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <svg className="size-2.5" viewBox="0 0 10 10"><rect width="10" height="10" rx="2" className={s.fill} /></svg>
            <span className="w-16 text-slate-600">{s.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{s.v}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars, e.g. inventory value by category. */
export function HBars({ rows, format }: { rows: { label: string; value: number }[]; format: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-slate-600">{r.label}</span>
            <span className="font-medium tabular-nums text-slate-900">{format(r.value)}</span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-brand-600 transition-[width] duration-500" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Stock level over the last days as a small area chart, with the reorder level as a dashed line. */
export function HistoryChart({ points, reorderLevel, labels }: { points: number[]; reorderLevel?: number; labels: string[] }) {
  const W = 420, H = 140, L = 30, R = 8, T = 10, B = 22;
  const top = Math.max(4, ...points, reorderLevel ?? 0) * 1.15;
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, points.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${line}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Stock level over ${points.length} days, now ${points.at(-1)}`}>
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="stroke-slate-200" />
      <text x={L - 6} y={y(0) + 4} textAnchor="end" className="fill-slate-400 text-[10px]">0</text>
      <text x={L - 6} y={y(Math.round(top / 1.15)) + 4} textAnchor="end" className="fill-slate-400 text-[10px] tabular-nums">{Math.round(top / 1.15)}</text>
      {reorderLevel !== undefined && (
        <>
          <line x1={L} x2={W - R} y1={y(reorderLevel)} y2={y(reorderLevel)} className="stroke-amber-400" strokeDasharray="4 4" />
          <text x={W - R} y={y(reorderLevel) - 4} textAnchor="end" className="fill-amber-600 text-[10px]">Reorder at {reorderLevel}</text>
        </>
      )}
      <path d={area} className="fill-teal-500/10" />
      <path d={line} className="fill-none stroke-teal-600" strokeWidth={2} strokeLinejoin="round" />
      {points.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === points.length - 1 ? 3.5 : 2} className="fill-teal-600" />)}
      {labels.map((l, i) => <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="fill-slate-400 text-[10px]">{l}</text>)}
    </svg>
  );
}
