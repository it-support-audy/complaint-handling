"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import { dtf } from "@/lib/intl";
import { INSIGHT_PRESETS, REL_UNITS, insightParams, insightWindow, type InsightWindow, type RelUnit } from "@/lib/period";
import { Button, btnCls, cn, inputCls } from "./ui";

type View = "menu" | "range" | "rel" | "exclude";
const itemCls = "flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 rounded-lg px-3 text-left text-sm font-semibold hover:bg-chip sm:min-h-10";
const KEYS = ["per", "month", "from", "to", "n", "u", "cur", "xd", "xm"];

/** Date filter with presets, a fixed or relative range, and days / months to leave out. Kept in the URL. */
export function DateFilter({ win, today }: { win: InsightWindow; today: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [from, setFrom] = useState(win.from);
  const [to, setTo] = useState(win.to);
  const [n, setN] = useState(String(win.n));
  const [unit, setUnit] = useState<RelUnit>(win.unit);
  const [cur, setCur] = useState(win.cur);
  const [exDays, setExDays] = useState(win.exDays);
  const [exMonths, setExMonths] = useState(win.exMonths);

  useEffect(() => {
    if (!view) return;
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setView(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setView(null);
      button.current?.focus();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [view]);

  const lang = locale === "id" ? "id-ID" : "en-GB";
  const utc = (day: string) => new Date(`${day}T00:00:00Z`);
  const fmt = (day: string, year: boolean) => dtf(lang, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(utc(day));
  const span = (w: { from: string; to: string }) => (w.from === w.to ? fmt(w.from, true) : `${fmt(w.from, w.from.slice(0, 4) !== w.to.slice(0, 4))} – ${fmt(w.to, true)}`);
  // 2023-01-01 was a Sunday.
  const dayName = (d: number, short = false) => dtf(lang, { weekday: short ? "short" : "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + d)));
  const monthName = (m: number, short = false) => dtf(lang, { month: short ? "short" : "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, m - 1, 1)));

  const go = (next: Partial<InsightWindow>) => {
    const p = new URLSearchParams(sp.toString());
    for (const k of KEYS) p.delete(k);
    for (const [k, v] of Object.entries(insightParams({ ...win, ...next }))) p.set(k, v);
    setView(null);
    router.push(`${path}?${p.toString()}`);
  };
  const openMenu = () => {
    setFrom(win.from);
    setTo(win.to);
    setN(String(win.n));
    setUnit(win.unit);
    setCur(win.cur);
    setExDays(win.exDays);
    setExMonths(win.exMonths);
    setView("menu");
  };
  const toggle = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v].sort((a, b) => a - b));

  const relN = Number(n);
  const relOk = Number.isInteger(relN) && relN >= 1 && relN <= 999;
  const rel = insightWindow({ per: "rel", n, u: unit, cur: cur ? "1" : "0" }, today);
  const rangeOk = Boolean(from && to) && from <= to && to <= today;
  const name =
    win.per === "range" ? span(win) : win.per === "rel" ? t(win.cur ? "dateFilter.relCur" : "dateFilter.relPrev", { n: win.n, unit: t(`dateFilter.units.${win.unit}`) }) : t(`dateFilter.presets.${win.per}`);
  const excluded = [...win.exDays.map((d) => dayName(d, true)), ...win.exMonths.map((m) => monthName(m, true))];

  return (
    <div ref={box} className="relative max-w-full">
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={view !== null}
        onClick={() => (view ? setView(null) : openMenu())}
        className={cn("inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-full border bg-white px-4 py-1.5 text-left text-sm hover:bg-chip", view ? "border-brand" : "border-line-strong")}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" className="flex-none text-brand" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        <span className="min-w-0">
          {t("dateFilter.label")}: <strong>{name}</strong>
          {win.per === "range" ? null : <span className="text-muted"> · {span(win)}</span>}
          {excluded.length ? <span className="text-warn"> · {t("dateFilter.except", { list: excluded.join(", ") })}</span> : null}
        </span>
        <span className="text-muted" aria-hidden="true">
          ▾
        </span>
      </button>

      {view ? (
        <div
          role="dialog"
          aria-label={t("dateFilter.label")}
          className="absolute top-[calc(100%+6px)] left-0 z-30 flex max-h-[70vh] w-[360px] max-w-[calc(100vw-64px)] flex-col overflow-y-auto rounded-xl bg-white p-2 shadow-[0_10px_30px_rgba(16,60,70,0.18)]"
        >
          {view === "menu" ? (
            <>
              {INSIGHT_PRESETS.map((group, i) => (
                <div key={i} className="mb-1 flex flex-col border-b border-line pb-1">
                  {group.map((p) => (
                    <button key={p} type="button" aria-current={win.per === p || undefined} className={cn(itemCls, win.per === p && "bg-brand-soft text-brand-dark")} onClick={() => go({ per: p })}>
                      {t(`dateFilter.presets.${p}`)}
                      {p === "all" ? null : <span className="text-xs font-normal whitespace-nowrap text-muted">{span(insightWindow({ per: p }, today))}</span>}
                    </button>
                  ))}
                </div>
              ))}
              {(["range", "rel", "exclude"] as const).map((v) => (
                <button key={v} type="button" className={cn(itemCls, (v === "exclude" ? excluded.length > 0 : win.per === v) && "bg-brand-soft text-brand-dark")} onClick={() => setView(v)}>
                  {t(`dateFilter.${v}`)}…
                </button>
              ))}
            </>
          ) : (
            <div className="flex flex-col gap-3 p-1.5">
              <button type="button" className="min-h-9 cursor-pointer self-start text-sm font-bold text-brand-dark hover:underline" onClick={() => setView("menu")}>
                ← {t(`dateFilter.${view}`)}
              </button>

              {view === "range" ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex min-w-0 flex-col gap-1 text-xs font-bold text-soft">
                      {t("history.from")}
                      <input type="date" className={cn(inputCls, "!px-2.5")} max={today} value={from} onChange={(e) => setFrom(e.target.value)} />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1 text-xs font-bold text-soft">
                      {t("history.to")}
                      <input type="date" className={cn(inputCls, "!px-2.5")} max={today} value={to} onChange={(e) => setTo(e.target.value)} />
                    </label>
                  </div>
                  {rangeOk ? null : <span className="text-xs text-special">{t("dateFilter.rangeErr")}</span>}
                  <Button disabled={!rangeOk} onClick={() => go({ per: "range", from, to })}>
                    {t("dateFilter.apply")}
                  </Button>
                </>
              ) : null}

              {view === "rel" ? (
                <>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="flex-none">{t("dateFilter.last")}</span>
                    <input type="number" min={1} max={999} aria-label={t("dateFilter.amount")} className={cn(inputCls, "!w-20 !px-2.5")} value={n} onChange={(e) => setN(e.target.value)} />
                    <select aria-label={t("dateFilter.unit")} className={cn(inputCls, "min-w-0 flex-1")} value={unit} onChange={(e) => setUnit(e.target.value as RelUnit)}>
                      {REL_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {t(`dateFilter.units.${u}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--color-brand)]" checked={cur} onChange={(e) => setCur(e.target.checked)} />
                    {t(`dateFilter.include.${unit}`)}
                  </label>
                  <span className={cn("text-xs", relOk ? "text-muted" : "text-special")}>{relOk ? span(rel) : t("dateFilter.relErr")}</span>
                  <Button disabled={!relOk} onClick={() => go({ per: "rel", n: relN, unit, cur })}>
                    {t("dateFilter.apply")}
                  </Button>
                </>
              ) : null}

              {view === "exclude" ? (
                <>
                  <span className="text-xs text-muted">{t("dateFilter.excludeHint")}</span>
                  {(
                    [
                      [t("dateFilter.exDays"), [1, 2, 3, 4, 5, 6, 0], exDays, setExDays, dayName],
                      [t("dateFilter.exMonths"), Array.from({ length: 12 }, (_, i) => i + 1), exMonths, setExMonths, monthName],
                    ] as const
                  ).map(([title, values, picked, set, label]) => (
                    <fieldset key={title} className="m-0 border-0 p-0">
                      <legend className="mb-1.5 p-0 text-xs font-bold text-soft">{title}</legend>
                      <div className="flex flex-wrap gap-1.5">
                        {values.map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={picked.includes(v)}
                            aria-label={label(v)}
                            onClick={() => set((list) => toggle(list, v))}
                            className={cn("min-h-9 cursor-pointer rounded-full border px-3 text-[13px] font-semibold", picked.includes(v) ? "border-warn bg-warn-soft text-warn line-through" : "border-line-strong bg-white hover:bg-chip")}
                          >
                            {label(v, true)}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  {exDays.length === 7 || exMonths.length === 12 ? <span className="text-xs text-special">{t("dateFilter.excludeErr")}</span> : null}
                  <div className="flex gap-2">
                    <button type="button" className={btnCls("ghost")} onClick={() => go({ exDays: [], exMonths: [] })}>
                      {t("dateFilter.clear")}
                    </button>
                    <Button className="flex-1" disabled={exDays.length === 7 || exMonths.length === 12} onClick={() => go({ exDays, exMonths })}>
                      {t("dateFilter.apply")}
                    </Button>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
