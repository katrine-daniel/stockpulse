import { useState } from "react";
import { cx } from "../lib/format.ts";

/** Grouped bars: units sold vs units restocked per day. Hand-drawn SVG, scaled to the largest value. */
export function MovementChart({ days }: { days: { label: string; sold: number; restocked: number }[] }) {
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
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="stroke-neutral-200" strokeDasharray={t === 0 ? undefined : "3 4"} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-neutral-400 text-[11px] tabular-nums">{t}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const cxm = padL + groupW * i + groupW / 2;
          return (
            <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + groupW * i} y={padT} width={groupW} height={H - padT - padB} className={hover === i ? "fill-neutral-100" : "fill-transparent"} />
              <rect x={cxm - barW - 2} y={y(d.sold)} width={barW} height={y(0) - y(d.sold)} rx={4} className="fill-violet-600" />
              <rect x={cxm + 2} y={y(d.restocked)} width={barW} height={y(0) - y(d.restocked)} rx={4} className="fill-violet-200" />
              <text x={cxm} y={H - 8} textAnchor="middle" className={cx("text-[11px]", i === days.length - 1 ? "fill-neutral-800 font-semibold" : "fill-neutral-500")}>
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs shadow-lg"
          style={{ left: `${((padL + groupW * hover + groupW / 2) / W) * 100}%`, transform: "translateX(-50%)" }}
        >
          <p className="font-semibold text-neutral-900">{days[hover].label}</p>
          <p className="text-neutral-600"><span className="mr-1 inline-block size-2 rounded-sm bg-violet-600" />Sold {days[hover].sold}</p>
          <p className="text-neutral-600"><span className="mr-1 inline-block size-2 rounded-sm bg-violet-200" />Restocked {days[hover].restocked}</p>
        </div>
      )}
      <div className="mt-2 flex gap-4 text-xs text-neutral-500">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-violet-600" />Units sold & reserved</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-violet-200" />Units restocked</span>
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
    { v: ok, cls: "stroke-emerald-500", fill: "fill-emerald-500", label: "Healthy" },
    { v: low, cls: "stroke-amber-400", fill: "fill-amber-400", label: "Low" },
    { v: out, cls: "stroke-rose-500", fill: "fill-rose-500", label: "Out" },
  ];
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 140 140" className="size-36 shrink-0" role="img" aria-label={`Stock health: ${ok} healthy, ${low} low, ${out} out of stock`}>
        <circle cx="70" cy="70" r={R} fill="none" className="stroke-neutral-100" strokeWidth="16" />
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
        <text x="70" y="72" textAnchor="middle" className="fill-neutral-900 font-display text-[22px] font-bold">
          {Math.round((ok / total) * 100)}%
        </text>
        <text x="70" y="89" textAnchor="middle" className="fill-neutral-500 text-[10px]">
          healthy
        </text>
      </svg>
      <ul className="space-y-2 text-sm">
        {segs.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <svg className="size-2.5" viewBox="0 0 10 10"><rect width="10" height="10" rx="2" className={s.fill} /></svg>
            <span className="w-16 text-neutral-600">{s.label}</span>
            <span className="font-semibold tabular-nums text-neutral-900">{s.v}</span>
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
            <span className="truncate text-neutral-600">{r.label}</span>
            <span className="font-medium tabular-nums text-neutral-900">{format(r.value)}</span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-neutral-100">
            <div className="h-2 rounded-full bg-violet-500 transition-[width] duration-500" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
