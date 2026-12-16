"use client";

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
}: {
  year: number;
  months: number[];
  years: number[];
  branches: { id: string; name: string }[];
  /** Selected branches; empty = all. */
  branchIds: string[];
  showBranches?: boolean;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const go = (next: { y?: number; m?: number[]; b?: string[] }) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("month");
    p.delete("branch");
    p.set("y", String(next.y ?? year));
    const m = next.m ?? months;
    p.set("m", m.length === 0 || m.length === 12 ? "all" : m.join(","));
    const b = next.b ?? branchIds;
    if (b.length && b.length < branches.length) p.set("b", b.join(","));
    else p.delete("b");
    router.push(`${path}?${p.toString()}`);
  };
  const monthName = (m: number) => new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, m - 1, 1)));
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <select aria-label={t("slicer.year")} className={selectCls} value={year} onChange={(e) => go({ y: Number(e.target.value) })}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <MultiSelect
        className="min-w-44"
        label={t("slicer.month")}
        allLabel={t("slicer.allMonths")}
        unitPlural={t("slicer.monthsUnit")}
        searchable={false}
        values={months.length === 12 ? [] : months.map(String)}
        options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName(i + 1) }))}
        onChange={(v) => go({ m: v.map(Number) })}
      />
      {showBranches ? (
        <MultiSelect
          className="min-w-48"
          label={t("common.branch")}
          allLabel={t("dash.allBranches")}
          unitPlural={t("slicer.branchesUnit")}
          values={branchIds.length === branches.length ? [] : branchIds}
          options={branches.map((b) => ({ value: b.id, label: b.name }))}
          onChange={(v) => go({ b: v })}
        />
      ) : null}
    </div>
  );
}
