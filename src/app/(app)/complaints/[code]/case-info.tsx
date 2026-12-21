"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Choice } from "@/components/choice";
import { SearchSelect } from "@/components/search-select";
import { Button, ErrorNote, Field, Modal, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { CATEGORIES, FORM_SOURCES, PRIORITIES, SCORE_MAX, SEVERITIES, SLA_DAYS, jakartaDay, type Category, type Priority, type Severity, type Source } from "@/lib/domain";
import { editScoreAction, updateCaseInfoAction, type ScoreInput } from "@/server/actions/complaints";

export type CaseInfo = {
  summary: string;
  source: Source;
  category: Category;
  priority: Priority;
  severity: Severity;
  branchId: string;
  treatmentDate: string;
  patient: { name: string; phone: string; mrNumber: string; unidentified: boolean };
};

/** "Edit case info" (header fields + patient) and, for an unidentified patient, "Identify patient". */
export function EditCaseInfo({ code, info, branches, identify }: { code: string; info: CaseInfo; branches: { id: string; name: string }[]; identify?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(info);
  const [identified, setIdentified] = useState(Boolean(identify));
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [today] = useState(() => jakartaDay());
  // An older case may still use a channel that is no longer offered (e-mail, survey link).
  const sources = FORM_SOURCES.includes(info.source as (typeof FORM_SOURCES)[number]) ? [...FORM_SOURCES] : [...FORM_SOURCES, info.source];

  const openDialog = () => {
    setF(info);
    setIdentified(Boolean(identify));
    setError("");
    setOpen(true);
  };
  const save = () => {
    if (f.summary.trim().length < 3) return setError(t("caseInfo.errTitle"));
    if (f.patient.name.trim().length < 2 || !f.branchId) return setError(t("log.errRequired"));
    if (f.treatmentDate && (f.treatmentDate < "2000-01-01" || f.treatmentDate > today)) return setError(t("log.errDate"));
    setError("");
    start(async () => {
      const res = await updateCaseInfoAction(code, {
        summary: f.summary,
        source: f.source,
        category: f.category,
        priority: f.priority,
        severity: f.severity,
        branchId: f.branchId,
        treatmentDate: f.treatmentDate,
        patient: { name: f.patient.name, phone: f.patient.phone, mrNumber: f.patient.mrNumber, identified },
      });
      if (!res.ok) return setError(t(res.error));
      setOpen(false);
      router.refresh();
    });
  };
  const pt = (k: "name" | "phone" | "mrNumber", v: string) => setF({ ...f, patient: { ...f.patient, [k]: v } });

  return (
    <>
      <Button variant={identify ? "primary" : "outline"} size="sm" onClick={openDialog}>
        {identify ? t("caseInfo.identify") : t("caseInfo.edit")}
      </Button>
      {open ? (
        <Modal title={identify ? t("caseInfo.identifyTitle") : t("caseInfo.title")} sub={t("caseInfo.sub")} onClose={() => setOpen(false)} wide>
          <div className="flex flex-col gap-4">
            <Field label={t("caseInfo.caseTitle")} hint={t("log.summaryHint")} required>
              <input className={inputCls} value={f.summary} maxLength={200} onChange={(e) => setF({ ...f, summary: e.target.value })} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("log.newName")} required>
                <input className={inputCls} value={f.patient.name} maxLength={120} onChange={(e) => pt("name", e.target.value)} />
              </Field>
              <Field label={t("log.newPhone")}>
                <input className={inputCls} value={f.patient.phone} inputMode="tel" maxLength={40} onChange={(e) => pt("phone", e.target.value)} />
              </Field>
              <Field label={t("log.mr")}>
                <input className={inputCls} value={f.patient.mrNumber} maxLength={40} placeholder={t("log.mrPh")} onChange={(e) => pt("mrNumber", e.target.value)} />
              </Field>
            </div>
            {info.patient.unidentified ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-warn-soft p-3 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]" checked={identified} onChange={(e) => setIdentified(e.target.checked)} />
                <span className="flex flex-col">
                  <span className="font-bold">{t("caseInfo.identified")}</span>
                  <span className="text-xs text-soft">{t("caseInfo.identifiedHint")}</span>
                </span>
              </label>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("log.branch")} required>
                <SearchSelect label={t("log.branch")} value={f.branchId} onChange={(v) => setF({ ...f, branchId: v })} placeholder={t("log.branchPh")} options={branches.map((b) => ({ value: b.id, label: b.name }))} />
              </Field>
              <Field label={t("log.treatDate")}>
                <input className={inputCls} type="date" min="2000-01-01" max={today} value={f.treatmentDate} onChange={(e) => setF({ ...f, treatmentDate: e.target.value })} />
              </Field>
            </div>
            <Field label={t("log.cameIn")}>
              <Choice label={t("log.cameIn")} value={f.source} onChange={(v) => setF({ ...f, source: v })} options={sources.map((s) => ({ value: s, label: t(`enums.source.${s}`) }))} />
            </Field>
            <Field label={t("log.category")} hint={t(`enums.categoryDesc.${f.category}`)}>
              <Choice label={t("log.category")} value={f.category} onChange={(v) => setF({ ...f, category: v })} options={CATEGORIES.map((c) => ({ value: c, label: t(`enums.category.${c}`) }))} />
            </Field>
            <Field label={t("log.severity")} hint={f.severity !== info.severity ? t("caseInfo.sevChange", { n: SLA_DAYS[f.severity] }) : t(`enums.severityDesc.${f.severity}`, { n: SLA_DAYS[f.severity] })}>
              <Choice label={t("log.severity")} value={f.severity} onChange={(v) => setF({ ...f, severity: v })} options={SEVERITIES.map((s) => ({ value: s, label: t(`enums.severity.${s}`) }))} />
            </Field>
            <Field label={t("log.priority")}>
              <Choice label={t("log.priority")} value={f.priority} onChange={(v) => setF({ ...f, priority: v })} options={PRIORITIES.map((p) => ({ value: p, label: t(`enums.priority.${p}`) }))} />
            </Field>
            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={save} disabled={pending}>
                {t("common.save")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** Head of Patrel corrects the handling score of a closed case, with a reason. */
export function EditScore({ code, score }: { code: string; score: Omit<ScoreInput, "note"> }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ ...score, note: "" });
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const parts = ["solution", "feedback", "completeness", "resolved"] as const;
  const total = parts.reduce((n, k) => n + f[k], 0);

  const save = () => {
    if (f.note.trim().length < 3) return setError(t("case.errScore"));
    setError("");
    start(async () => {
      const res = await editScoreAction(code, f);
      if (!res.ok) return setError(t(res.error));
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => (setF({ ...score, note: "" }), setError(""), setOpen(true))}>
        {t("score.edit")}
      </Button>
      {open ? (
        <Modal title={t("score.title")} sub={t("score.sub")} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3">
            {parts.map((k) => (
              <Field key={k} label={`${t(`score.${k}`)} (0–${SCORE_MAX[k]})`}>
                <input
                  className={cn(inputCls, "max-w-[140px]")}
                  type="number"
                  min={0}
                  max={SCORE_MAX[k]}
                  value={f[k]}
                  onChange={(e) => setF({ ...f, [k]: Math.max(0, Math.min(SCORE_MAX[k], Math.round(Number(e.target.value) || 0))) })}
                />
              </Field>
            ))}
            <span className="text-sm font-extrabold">{t("score.total", { n: total })}</span>
            <Field label={t("score.note")} required>
              <textarea className={cn(inputCls, "!h-20 py-2")} value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </Field>
            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={save} disabled={pending}>
                {t("common.save")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
