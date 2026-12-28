"use client";

import { useOptimistic, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/i18n/client";
import { MultiSelect } from "./search-select";

const selectCls = "h-11 cursor-pointer rounded-full border border-line-strong bg-white px-4 text-sm font-semibold";

/**
 * Year → months → branches filter. Months run January to December (names only); both months and
 * branches can be multi-selected, with "select all", and branches can be searched.
 */
export function PeriodSlicer({
  year,
  months,
  years,
  branches,
  branchIds,
  showBranches = true,
  allTimeLabel,
}: {
  /** null = all time (only with allTimeLabel). */
  year: number | null;
  months: number[];
  years: number[];
  branches: { id: string; name: string }[];
  /** Selected branches; empty = all. */
  branchIds: string[];
  showBranches?: boolean;
  /** Adds an "all time" choice to the year list (no date filter). */
  allTimeLabel?: string;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  // What was picked shows at once and is what the next click builds on: until the page has been
  // loaded the props still hold the old choice, and a quick second click would undo the first.
  const [pending, startTransition] = useTransition();
  const [pick, setPick] = useOptimistic({ year, months, branchIds });
  const go = (next: { y?: number | null; m?: number[]; b?: string[] }) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("month");
    p.delete("branch");
    const y = next.y === undefined ? pick.year : next.y;
    const m = next.m ?? (pick.year === null ? [] : pick.months);
    if (y === null) {
      p.delete("y");
      p.delete("m");
    } else {
      p.set("y", String(y));
      p.set("m", m.length === 0 || m.length === 12 ? "all" : m.join(","));
    }
    const b = next.b ?? pick.branchIds;
    if (b.length && b.length < branches.length) p.set("b", b.join(","));
    else p.delete("b");
    startTransition(() => {
      setPick({ year: y, months: m, branchIds: b });
      router.push(`${path}?${p.toString()}`);
    });
  };
  const monthName = (m: number) => new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, m - 1, 1)));
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <select aria-label={t("slicer.year")} className={selectCls} value={pick.year ?? ""} onChange={(e) => go({ y: e.target.value ? Number(e.target.value) : null })}>
        {allTimeLabel ? <option value="">{allTimeLabel}</option> : null}
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      {pick.year === null ? null : (
      <MultiSelect
        className="min-w-44"
        label={t("slicer.month")}
        allLabel={t("slicer.allMonths")}
        unitPlural={t("slicer.monthsUnit")}
        searchable={false}
        values={pick.months.length === 12 ? [] : pick.months.map(String)}
        options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName(i + 1) }))}
        onChange={(v) => go({ m: v.map(Number) })}
      />
      )}
      {showBranches ? (
        <MultiSelect
          className="min-w-48"
          label={t("common.branch")}
          allLabel={t("dash.allBranches")}
          unitPlural={t("slicer.branchesUnit")}
          values={pick.branchIds.length === branches.length ? [] : pick.branchIds}
          options={branches.map((b) => ({ value: b.id, label: b.name }))}
          onChange={(v) => go({ b: v })}
        />
      ) : null}
      <span role="status" className="text-[13px] text-muted">
        {pending ? t("common.loading") : null}
      </span>
    </div>
  );
}
