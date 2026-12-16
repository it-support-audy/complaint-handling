"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/i18n/client";
import { SPECIALISTS, specialistOf } from "@/lib/domain";
import { SearchSelect, type Option } from "./search-select";

const selectCls = "h-11 max-w-52 cursor-pointer rounded-full border border-line-strong bg-white px-4 text-sm disabled:cursor-not-allowed disabled:bg-chip disabled:text-muted";

/**
 * Doctor / specialist / taxonomy category / unit / branch filter of Riwayat and Insight.
 * Doctor, category and branch can be searched; picking a doctor locks the specialist to theirs.
 * Other query parameters (month, period …) are kept.
 */
export function ReportFilters({
  doctor,
  spec,
  category,
  unit,
  branch,
  doctors,
  categories,
  units,
  branches,
}: {
  doctor: string;
  spec: string;
  category: string;
  unit: string;
  branch: string;
  doctors: string[];
  categories: Option[];
  units: Option[];
  branches: Option[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const go = (next: Record<string, string>) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("domain");
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    router.push(`${path}?${p.toString()}`);
  };
  return (
    <>
      <SearchSelect
        className="w-56"
        label={t("history.fDoctor")}
        value={doctor}
        allowEmpty
        emptyLabel={t("history.allDoctors")}
        options={doctors.map((d) => ({ value: d, label: d, hint: specialistOf(d) }))}
        onChange={(v) => go({ doctor: v, spec: v ? specialistOf(v) : "" })}
      />
      <select
        aria-label={t("history.fSpec")}
        title={doctor ? t("history.specLocked") : undefined}
        className={selectCls}
        value={doctor ? specialistOf(doctor) : spec}
        disabled={Boolean(doctor)}
        onChange={(e) => go({ spec: e.target.value })}
      >
        <option value="">{t("history.allSpecs")}</option>
        {SPECIALISTS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <SearchSelect className="w-60" label={t("history.fCategory")} value={category} allowEmpty emptyLabel={t("history.allCategories")} options={categories} onChange={(v) => go({ category: v })} />
      <select aria-label={t("history.fUnit")} className={selectCls} value={unit} onChange={(e) => go({ unit: e.target.value })}>
        <option value="">{t("history.allUnits")}</option>
        {units.map((u) => (
          <option key={u.value} value={u.value}>
            {u.label}
          </option>
        ))}
      </select>
      <SearchSelect className="w-52" label={t("common.branch")} value={branch} allowEmpty emptyLabel={t("dash.allBranches")} options={branches} onChange={(v) => go({ branch: v })} />
    </>
  );
}
