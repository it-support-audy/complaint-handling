"use client";

import { useI18n } from "@/i18n/client";
import { SPECIALISTS, specialistOf } from "@/lib/domain";
import { useFilterNav } from "./filter-bar";
import { MultiSelect, SearchSelect, type Option } from "./search-select";

const selectCls = "h-11 max-w-52 cursor-pointer rounded-full border border-line-strong bg-white px-4 text-sm disabled:cursor-not-allowed disabled:bg-chip disabled:text-muted";

/** A short list of choices (status, user handling …), kept in the URL under `name`. */
export function FilterSelect({ name, label, value, options, allLabel }: { name: string; label: string; value: string; options: Option[]; /** First choice with value "". */ allLabel?: string }) {
  const { pick, go } = useFilterNav();
  return (
    <select aria-label={label} className={selectCls} value={pick(name, value)} onChange={(e) => go({ [name]: e.target.value })}>
      {allLabel ? <option value="">{allLabel}</option> : null}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Branch filter of pages where several branches can be picked; an empty list means all. */
export function BranchFilter({ value, options }: { value: string[]; options: Option[] }) {
  const { t } = useI18n();
  const { pick, go } = useFilterNav();
  return (
    <MultiSelect
      className="w-52"
      label={t("common.branch")}
      allLabel={t("dash.allBranches")}
      unitPlural={t("common.branchesUnit")}
      values={pick("b", value.join(",")).split(",").filter(Boolean)}
      options={options}
      onChange={(v) => go({ b: v.join(","), branch: undefined })}
    />
  );
}

/**
 * Doctor / specialist / taxonomy category / unit / branch filter of the report pages. A page without
 * categories, units or a single branch leaves those out. Doctor, category and branch can be searched;
 * picking a doctor locks the specialist to theirs.
 */
export function ReportFilters({
  doctor,
  spec,
  category = "",
  unit = "",
  branch = "",
  doctors,
  categories,
  units,
  branches,
}: {
  doctor: string;
  spec: string;
  category?: string;
  unit?: string;
  branch?: string;
  doctors: string[];
  categories?: Option[];
  units?: Option[];
  branches?: Option[];
}) {
  const { t } = useI18n();
  const { pick, go } = useFilterNav();
  const doc = pick("doctor", doctor);
  return (
    <>
      <SearchSelect
        className="w-56"
        label={t("history.fDoctor")}
        value={doc}
        allowEmpty
        emptyLabel={t("history.allDoctors")}
        options={doctors.map((d) => ({ value: d, label: d, hint: specialistOf(d) }))}
        onChange={(v) => go({ doctor: v, spec: v ? specialistOf(v) : "" })}
      />
      <select
        aria-label={t("history.fSpec")}
        title={doc ? t("history.specLocked") : undefined}
        className={selectCls}
        value={doc ? specialistOf(doc) : pick("spec", spec)}
        disabled={Boolean(doc)}
        onChange={(e) => go({ spec: e.target.value })}
      >
        <option value="">{t("history.allSpecs")}</option>
        {SPECIALISTS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      {categories ? (
        <SearchSelect
          className="w-60"
          label={t("history.fCategory")}
          value={pick("category", category)}
          allowEmpty
          emptyLabel={t("history.allCategories")}
          options={categories}
          onChange={(v) => go({ category: v, domain: undefined })}
        />
      ) : null}
      {units ? <FilterSelect name="unit" label={t("history.fUnit")} value={unit} options={units} allLabel={t("history.allUnits")} /> : null}
      {branches ? <SearchSelect className="w-52" label={t("common.branch")} value={pick("branch", branch)} allowEmpty emptyLabel={t("dash.allBranches")} options={branches} onChange={(v) => go({ branch: v })} /> : null}
    </>
  );
}
