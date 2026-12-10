import { cn } from "./ui";

export type Part = { label: string; value: number; color: string };

/** Vertical stacked bars, one column per group. */
export function StackedBars({ groups, height = 160 }: { groups: { label: string; parts: Part[] }[]; height?: number }) {
  const max = Math.max(1, ...groups.map((g) => g.parts.reduce((a, p) => a + p.value, 0)));
  // Legend shows each series' total over all groups.
  const legend = (groups[0]?.parts ?? []).map((p, i) => ({ ...p, value: groups.reduce((a, g) => a + (g.parts[i]?.value ?? 0), 0) }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2 overflow-x-auto" style={{ height: height + 40 }}>
        {groups.map((g) => {
          const total = g.parts.reduce((a, p) => a + p.value, 0);
          return (
            <div key={g.label} className="flex min-w-10 flex-1 flex-col items-center gap-1.5">
              <span className="text-xs font-extrabold">{total}</span>
              <div className="flex w-7 flex-col-reverse overflow-hidden rounded-md bg-[#EEF4F5]" style={{ height: Math.max(4, Math.round((total / max) * height)) }}>
                {g.parts.map((p) => (
                  <span key={p.label} title={`${p.label}: ${p.value}`} style={{ height: `${total ? (p.value / total) * 100 : 0}%`, background: p.color }} />
                ))}
              </div>
              <span className="text-[11px] font-semibold whitespace-nowrap text-muted max-sm:text-xs">{g.label}</span>
            </div>
          );
        })}
      </div>
      <Legend parts={legend} />
    </div>
  );
}

/** Grouped vertical bars (one bar per series inside each group). */
export function GroupedBars({ groups, series, height = 150 }: { groups: { label: string; values: number[] }[]; series: { label: string; color: string }[]; height?: number }) {
  const max = Math.max(1, ...groups.flatMap((g) => g.values));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-4 overflow-x-auto pb-1" style={{ height: height + 44 }}>
        {groups.map((g) => (
          <div key={g.label} className="flex min-w-16 flex-1 flex-col items-center gap-1.5">
            <div className="flex items-end gap-[3px]" style={{ height }}>
              {g.values.map((v, i) => (
                <span
                  key={i}
                  title={`${series[i]?.label}: ${v}`}
                  className="block w-2.5 rounded-t-[3px]"
                  style={{ height: Math.max(2, Math.round((v / max) * height)), background: series[i]?.color }}
                />
              ))}
            </div>
            <span className="max-w-24 truncate text-center text-[11px] font-semibold text-muted max-sm:text-xs" title={g.label}>
              {g.label}
            </span>
          </div>
        ))}
      </div>
      <Legend parts={series.map((s) => ({ ...s, value: 0 }))} hideValues />
    </div>
  );
}

export function Legend({ parts, hideValues }: { parts: Part[]; hideValues?: boolean }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {parts.map((p) => (
        <span key={p.label} className="inline-flex items-center gap-1.5 text-xs font-semibold text-soft">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
          {p.label}
          {hideValues ? null : <span className="font-extrabold text-ink">{p.value}</span>}
        </span>
      ))}
    </div>
  );
}

/** Donut chart drawn with a conic gradient, legend with share in percent. */
export function Donut({ parts, size = 132, empty }: { parts: Part[]; size?: number; empty: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  let acc = 0;
  const stops = parts
    .filter((p) => p.value > 0)
    .map((p) => {
      const a = (acc / total) * 360;
      acc += p.value;
      return `${p.color} ${a}deg ${(acc / total) * 360}deg`;
    });
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div
        role="img"
        aria-label={parts.map((p) => `${p.label} ${p.value}`).join(", ")}
        className="relative flex-none rounded-full"
        style={{ width: size, height: size, background: total ? `conic-gradient(${stops.join(",")})` : "#EEF4F5" }}
      >
        <span className="absolute inset-[22%] flex items-center justify-center rounded-full bg-white text-lg font-extrabold">{total}</span>
      </div>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1.5 p-0">
        {total ? (
          parts.map((p) => (
            <li key={p.label} className="flex items-center gap-2 text-[13px]">
              <span className="h-2.5 w-2.5 flex-none rounded-sm" style={{ background: p.color }} />
              <span className="min-w-0 flex-1 truncate" title={p.label}>
                {p.label}
              </span>
              <span className="font-extrabold">{p.value}</span>
              <span className="w-10 text-right text-xs text-muted">{Math.round((p.value / total) * 100)}%</span>
            </li>
          ))
        ) : (
          <li className="text-sm text-muted">{empty}</li>
        )}
      </ul>
    </div>
  );
}

/** Horizontal share bar used in ranked lists. */
export function ShareBar({ pct, className }: { pct: number; className?: string }) {
  return (
    <span className={cn("block h-2 overflow-hidden rounded-full bg-[#E4ECEE]", className)}>
      <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}

export const PALETTE = ["#0B7F70", "#2F86C1", "#7A5CC7", "#E08A2B", "#C8437A", "#14A08A", "#B8860B", "#5B3FA0", "#9A3D17", "#6B7F86"];
