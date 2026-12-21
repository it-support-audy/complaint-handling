"use client";

import { useI18n } from "@/i18n/client";
import { rupiah, specialistOf } from "@/lib/domain";
import type { TaxNode } from "@/lib/taxonomy";
import { SearchSelect } from "./search-select";
import { Field, cn, inputCls } from "./ui";

export type TaxonomyValue = {
  unitId: string;
  doctorName: string;
  specialist: string;
  transactionValue: number | null;
  domainId: string;
  categoryId: string;
  treatmentId: string;
  subTreatmentId: string;
};
type Unit = { id: string; name: string };

const isDoctorUnit = (units: Unit[], unitId: string) => /dokter gigi/i.test(units.find((u) => u.id === unitId)?.name ?? "");
const kidsOf = (nodes: TaxNode[], parentId: string | null) => (parentId === "" ? [] : nodes.filter((n) => n.parentId === parentId).sort((a, b) => a.position - b.position));

/** Required fields that are still empty. Treatment levels only count when the level above has children. */
export function missingTaxonomy(v: TaxonomyValue, units: Unit[], nodes: TaxNode[]) {
  const out = new Set<keyof TaxonomyValue>();
  if (!v.unitId) out.add("unitId");
  if (isDoctorUnit(units, v.unitId) && !v.doctorName.trim()) out.add("doctorName");
  if (!v.domainId) out.add("domainId");
  if (!v.categoryId) out.add("categoryId");
  if (!v.treatmentId && kidsOf(nodes, v.categoryId).length) out.add("treatmentId");
  if (!v.subTreatmentId && kidsOf(nodes, v.treatmentId).length) out.add("subTreatmentId");
  return out;
}

/** Scrolls to the first field marked as empty inside `box` and puts the cursor in it. */
export function focusFirstInvalid(box: HTMLElement | null) {
  requestAnimationFrame(() => {
    const el = box?.querySelector<HTMLElement>(".field-invalid");
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    // A search field would open its list on focus and hide the message.
    el.querySelector<HTMLElement>("input:not([role=combobox]), select, textarea, button")?.focus({ preventScroll: true });
  });
}

/** Unit, doctor, transaction and taxonomy of a complaint: the same block when closing a case and when correcting it later. */
export function TaxonomyFields({
  value: f,
  onChange,
  units,
  nodes,
  doctors,
  compTotal,
  missing,
}: {
  value: TaxonomyValue;
  onChange: (patch: Partial<TaxonomyValue>) => void;
  units: Unit[];
  nodes: TaxNode[];
  doctors: string[];
  /** Total of the case's compensation requests; above 0 it is the transaction value and locked. */
  compTotal: number;
  /** Fields to mark as empty (after a submit attempt). */
  missing: ReadonlySet<string>;
}) {
  const { t } = useI18n();
  const isDoctor = isDoctorUnit(units, f.unitId);
  const err = (k: keyof TaxonomyValue) => (missing.has(k) ? t("common.fieldRequired") : undefined);
  const pick = (key: "domainId" | "categoryId" | "treatmentId" | "subTreatmentId", label: string, options: TaxNode[], reset: Partial<TaxonomyValue>) => (
    <Field label={label} required={options.length > 0 || key === "categoryId"} error={err(key)}>
      <select className={inputCls} value={f[key]} disabled={options.length === 0} onChange={(e) => onChange({ ...reset, [key]: e.target.value })}>
        <option value="">{t("common.pick")}</option>
        {options.map((n) => (
          <option key={n.id} value={n.id}>
            {n.label}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-canvas p-4">
      <span className="text-[13px] font-extrabold">{t("case.taxTitle")}</span>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label={t("case.unit")} required error={err("unitId")}>
          <select className={inputCls} value={f.unitId} onChange={(e) => onChange({ unitId: e.target.value })}>
            <option value="">{t("common.pick")}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("case.fDoctor")} hint={isDoctor ? undefined : t("case.doctorOnly")} required={isDoctor} error={err("doctorName")}>
          {isDoctor ? (
            <SearchSelect
              label={t("case.fDoctor")}
              value={f.doctorName}
              placeholder={t("case.doctorPh")}
              allowCustom
              options={doctors.map((d) => ({ value: d, label: d, hint: specialistOf(d) }))}
              onChange={(v) => onChange({ doctorName: v, specialist: specialistOf(v) })}
            />
          ) : (
            <input className={inputCls} disabled value="" placeholder={t("case.doctorPh")} />
          )}
        </Field>
        <Field label={t("case.fSpecialist")} hint={isDoctor ? (f.doctorName ? t("case.specAuto") : t("case.specPick")) : undefined}>
          <div className={cn(inputCls, "flex items-center justify-between bg-canvas text-soft")} aria-readonly="true">
            <span className="font-semibold">{isDoctor && f.specialist ? f.specialist : "—"}</span>
            <span aria-hidden="true">🔒</span>
          </div>
        </Field>
        <Field label={t("case.fTrxValue")} hint={compTotal > 0 ? t("case.fTrxAuto") : t("case.fTrxHint")}>
          {compTotal > 0 ? (
            <div className={cn(inputCls, "flex items-center justify-between bg-canvas font-bold")} aria-readonly="true">
              <span>{rupiah(compTotal)}</span>
              <span aria-hidden="true">🔒</span>
            </div>
          ) : (
            <input
              className={inputCls}
              type="number"
              min={0}
              step={1000}
              value={f.transactionValue ?? ""}
              onChange={(e) => onChange({ transactionValue: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            />
          )}
        </Field>
        {pick("domainId", t("case.domain"), kidsOf(nodes, null), { categoryId: "", treatmentId: "", subTreatmentId: "" })}
        {pick("categoryId", t("case.fCat"), kidsOf(nodes, f.domainId), { treatmentId: "", subTreatmentId: "" })}
        {pick("treatmentId", t("case.treatment"), kidsOf(nodes, f.categoryId), { subTreatmentId: "" })}
        {pick("subTreatmentId", t("case.subTreatment"), kidsOf(nodes, f.treatmentId), {})}
      </div>
      <span className="text-xs text-muted">{t("case.taxHint")}</span>
    </div>
  );
}
