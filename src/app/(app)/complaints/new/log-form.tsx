"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { readText } from "@/lib/clipboard";
import { Choice } from "@/components/choice";
import { SearchSelect } from "@/components/search-select";
import { ChronologyEditor } from "@/components/chronology-editor";
import { Avatar, Button, Card, ErrorNote, Field, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { CATEGORIES, FORM_SOURCES, PRIORITIES, SEVERITIES, SLA_DAYS, jakartaDay, slaDue, type Category, type Priority, type Severity, type Source } from "@/lib/domain";
import { textToDoc, type RichNode } from "@/lib/rich";
import type { LogDraft } from "@/server/raise-draft";
import { FileAttach, type Attachment } from "@/components/file-attach";
import { autoMembersAction, createComplaintAction, mergeIntoCaseAction, patientOpenCasesAction, searchPatientsAction } from "@/server/actions/complaints";

type Patient = { id: string; name: string; phone: string | null; mrNumber: string | null };
type Person = { id: string; name: string; roleName: string; away: "leave" | "dayoff" | null };

function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-bold text-soft">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </div>
  );
}

export function LogForm({
  branches,
  people,
  meId,
  canOpenCase,
  urgent,
  draft,
}: {
  branches: { id: string; name: string }[];
  people: Person[];
  meId: string;
  canOpenCase: boolean;
  urgent: string;
  /** Pre-filled from a survey answer / Google review ("Raise as complaint"). */
  draft?: LogDraft | null;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const [source, setSource] = useState<Source>(draft?.source ?? "pr");
  const [category, setCategory] = useState<Category>(draft?.category ?? "clinical");
  const [severity, setSeverity] = useState<Severity>(draft?.severity ?? "mild");
  const [priority, setPriority] = useState<Priority>(draft?.priority ?? "high");
  const [summary, setSummary] = useState(draft?.summary ?? "");
  const [initialDoc] = useState(() => (draft?.chronologyText ? textToDoc(draft.chronologyText) : null));
  const [doc, setDoc] = useState<RichNode | null>(initialDoc);
  const [branchId, setBranchId] = useState(draft?.branchId ?? (branches.length === 1 ? branches[0].id : ""));
  const [treatmentDate, setTreatmentDate] = useState("");
  const [today] = useState(() => jakartaDay());

  const [mode, setMode] = useState<"existing" | "new" | "unidentified">(draft?.patient.mode ?? "existing");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Patient[] | null>(null);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [dups, setDups] = useState<{ code: string | null; branchName: string; createdAt: Date; canMerge: boolean }[]>([]);
  const [mr, setMr] = useState("");
  const [newPt, setNewPt] = useState({ name: draft?.patient.name ?? "", phone: draft?.patient.phone ?? "", mrNumber: "" });

  const [autoMembers, setAutoMembers] = useState<{ id: string; name: string; away: "leave" | "dayoff" | null }[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [callback, setCallback] = useState(false);
  const [extra, setExtra] = useState<string[]>([]);

  // Patient search, debounced.
  useEffect(() => {
    if (mode !== "existing" || patient || query.trim().length < 2) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const rows = await searchPatientsAction(query);
      if (!stale) setResults(rows);
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, mode, patient]);

  // People who join automatically depend on the branch, severity and priority.
  useEffect(() => {
    if (!branchId) return;
    let stale = false;
    autoMembersAction(branchId, severity, priority).then((rows) => !stale && setAutoMembers(rows));
    return () => {
      stale = true;
    };
  }, [branchId, severity, priority]);

  const choosePatient = (p: Patient) => {
    setPatient(p);
    setMr(p.mrNumber ?? "");
    setResults(null);
    setQuery("");
    patientOpenCasesAction(p.id).then(setDups);
  };
  const clearPatient = () => {
    setPatient(null);
    setMr("");
    setDups([]);
  };
  const pasteMr = async (apply: (v: string) => void) => {
    // Only possible on HTTPS; on plain HTTP the field is simply typed / pasted with Ctrl+V.
    const v = (await readText()).trim().slice(0, 40);
    if (v) apply(v);
  };
  const mrField = (value: string, apply: (v: string) => void) => (
    <Field label={t("log.mr")}>
      <div className="flex gap-2">
        <input className={inputCls} value={value} maxLength={40} placeholder={t("log.mrPh")} onChange={(e) => apply(e.target.value)} />
        <Button variant="outline" onClick={() => pasteMr(apply)}>
          {t("log.paste")}
        </Button>
      </div>
    </Field>
  );
  const goAfter = (res: { code: string; canOpen: boolean }) => router.push(res.canOpen ? `/complaints/${res.code}` : "/my-cases");
  const merge = (code: string) => {
    if (!patient) return;
    if (summary.trim().length < 3) return setError(t("log.errMerge"));
    setError("");
    start(async () => {
      const res = await mergeIntoCaseAction({ code, patientId: patient.id, source, summary, chronology: doc });
      if (!res.ok) return setError(t(res.error));
      goAfter(res);
    });
  };

  const [now] = useState(() => new Date());
  const due = slaDue(severity, now);
  const doneDays = SLA_DAYS[severity];
  const autoIds = new Set(branchId ? autoMembers.map((m) => m.id) : []);
  const candidates = people.filter((p) => !autoIds.has(p.id) && !extra.includes(p.id) && p.id !== meId);
  const personById = new Map(people.map((p) => [p.id, p]));
  const awayCount = (branchId ? autoMembers.filter((m) => m.away).length : 0) + extra.filter((id) => personById.get(id)?.away).length;

  const submit = () => {
    const patientInput =
      mode === "existing"
        ? patient
          ? { mode: "existing" as const, id: patient.id, mrNumber: mr }
          : null
        : mode === "unidentified"
          ? { mode: "unidentified" as const, name: newPt.name, phone: newPt.phone }
          : { mode: "new" as const, ...newPt };
    if (!patientInput || !branchId || summary.trim().length < 3 || (mode === "new" && newPt.name.trim().length < 2)) return setError(t("log.errRequired"));
    if (treatmentDate && (treatmentDate < "2000-01-01" || treatmentDate > today)) return setError(t("log.errDate"));
    setError("");
    start(async () => {
      const res = await createComplaintAction({
        source,
        category,
        severity,
        priority,
        summary,
        chronology: doc,
        branchId,
        treatmentDate,
        patient: patientInput,
        extraMemberIds: extra,
        attachmentIds: files.map((x) => x.id),
        callback,
        origin: draft?.origin ?? null,
      });
      if (!res.ok) return setError(t(res.error));
      goAfter(res);
    });
  };

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[1fr_320px]">
      <Card className="flex flex-col gap-5">
        {draft ? (
          <div className="flex flex-col gap-0.5 rounded-xl bg-brand-soft p-3 text-[13px] text-brand-dark">
            <strong>{draft.label}</strong>
            <span>{t("log.fromHint")}</span>
          </div>
        ) : null}
        <Group label={t("log.cameIn")}>
          <Choice label={t("log.cameIn")} value={source} onChange={setSource} options={FORM_SOURCES.map((s) => ({ value: s, label: t(`enums.source.${s}`) }))} />
        </Group>

        <Group label={t("log.patient")}>
          <Choice
            label={t("log.patient")}
            value={mode}
            onChange={(m) => {
              setMode(m);
              clearPatient();
            }}
            options={[
              { value: "existing", label: t("log.regPt") },
              { value: "new", label: t("log.newPt") },
              { value: "unidentified", label: t("log.unidPt") },
            ]}
          />
          {mode === "existing" ? (
            patient ? (
              <div className="mt-1 flex flex-col gap-3">
                <div className="flex items-center gap-3 rounded-xl bg-brand-soft p-3">
                  <Avatar name={patient.name} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-bold">{patient.name}</span>
                    <span className="text-xs text-soft">{[patient.mrNumber, patient.phone].filter(Boolean).join(" · ") || t("common.none")}</span>
                  </span>
                  <Button variant="outline" size="sm" onClick={clearPatient}>
                    {t("common.edit")}
                  </Button>
                </div>
                <div className="max-w-[420px]">{mrField(mr, setMr)}</div>
                <span className="text-xs text-muted">{t("log.mrHint")}</span>
              </div>
            ) : (
              <div className="relative mt-1">
                <input
                  className={inputCls}
                  value={query}
                  placeholder={t("log.ptSearch")}
                  aria-label={t("log.ptSearch")}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (e.target.value.trim().length < 2) setResults(null);
                  }}
                />
                {results ? (
                  <div className="absolute inset-x-0 top-12 z-20 flex max-h-64 flex-col overflow-y-auto rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]">
                    {results.length === 0 ? <span className="p-2.5 text-[13px] text-muted">{t("log.ptNone")}</span> : null}
                    {results.map((p) => (
                      <button key={p.id} type="button" onClick={() => choosePatient(p)} className="flex cursor-pointer items-center gap-2.5 rounded-lg p-2 text-left hover:bg-chip">
                        <Avatar name={p.name} size={28} />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-sm font-bold">{p.name}</span>
                          <span className="text-xs text-muted">{[p.mrNumber, p.phone].filter(Boolean).join(" · ")}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          ) : mode === "unidentified" ? (
            <div className="mt-1 grid gap-3 sm:grid-cols-2">
              <Field label={t("log.unidName")}>
                <input className={inputCls} value={newPt.name} maxLength={120} placeholder={t("log.unidNamePh")} onChange={(e) => setNewPt({ ...newPt, name: e.target.value })} />
              </Field>
              <Field label={t("log.newPhone")}>
                <input className={inputCls} value={newPt.phone} inputMode="tel" onChange={(e) => setNewPt({ ...newPt, phone: e.target.value })} />
              </Field>
              <span className="text-xs text-muted sm:col-span-2">{t("log.unidHint")}</span>
            </div>
          ) : (
            <div className="mt-1 grid gap-3 sm:grid-cols-3">
              <Field label={t("log.newName")} required>
                <input className={inputCls} value={newPt.name} onChange={(e) => setNewPt({ ...newPt, name: e.target.value })} />
              </Field>
              <Field label={t("log.newPhone")}>
                <input className={inputCls} value={newPt.phone} inputMode="tel" onChange={(e) => setNewPt({ ...newPt, phone: e.target.value })} />
              </Field>
              {mrField(newPt.mrNumber, (v) => setNewPt({ ...newPt, mrNumber: v }))}
              <span className="text-xs text-muted sm:col-span-3">{t("log.mrHint")}</span>
            </div>
          )}
        </Group>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("log.branch")} required>
            <SearchSelect label={t("log.branch")} value={branchId} onChange={setBranchId} placeholder={t("log.branchPh")} options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          </Field>
          <Field label={t("log.treatDate")} hint={t("log.treatHint")}>
            <input className={inputCls} type="date" min="2000-01-01" max={today} value={treatmentDate} onChange={(e) => setTreatmentDate(e.target.value)} />
          </Field>
        </div>

        {/* One line under each choice explains the picked option (no repeated text in the buttons). */}
        <Group label={t("log.category")} hint={t(`enums.categoryDesc.${category}`)}>
          <Choice label={t("log.category")} value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c, label: t(`enums.category.${c}`) }))} />
        </Group>
        <Group label={t("log.severity")} hint={t(`enums.severityDesc.${severity}`, { n: doneDays })}>
          <Choice label={t("log.severity")} value={severity} onChange={setSeverity} options={SEVERITIES.map((s) => ({ value: s, label: t(`enums.severity.${s}`) }))} />
        </Group>
        <Group label={t("log.priority")} hint={t(`enums.priorityNote.${priority}`)}>
          <Choice label={t("log.priority")} value={priority} onChange={setPriority} options={PRIORITIES.map((p) => ({ value: p, label: t(`enums.priority.${p}`) }))} />
        </Group>

        <Field label={t("log.summary")} hint={t("log.summaryHint")} required>
          <input className={inputCls} value={summary} maxLength={200} placeholder={t("log.summaryPh")} onChange={(e) => setSummary(e.target.value)} />
        </Field>

        <Group label={t("log.chrono")} hint={t("log.chronoHint")}>
          <ChronologyEditor onChange={setDoc} initial={initialDoc} />
          <FileAttach value={files} onChange={setFiles} className="mt-2" />
        </Group>

        <Group label={t("log.assign")} hint={t("log.assignHint")}>
          <div className="flex flex-wrap items-center gap-2">
            {branchId
              ? autoMembers.map((m) => (
                  <span key={m.id} className="inline-flex items-center gap-1.5 rounded-full bg-chip py-1 pr-3 pl-1 text-[13px] font-semibold">
                    <Avatar name={m.name} size={24} />
                    {m.name}
                    <span className="text-[11px] max-sm:text-xs font-bold text-muted">{t("log.auto")}</span>
                    {m.away ? <span className="text-[11px] max-sm:text-xs font-bold text-warn">· {t(`away.${m.away}`)}</span> : null}
                  </span>
                ))
              : null}
            {extra.map((id) => (
              <span key={id} className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft py-1 pr-1.5 pl-1 text-[13px] font-semibold text-brand-dark">
                <Avatar name={personById.get(id)?.name ?? "?"} size={24} />
                {personById.get(id)?.name}
                {personById.get(id)?.away ? <span className="text-[11px] max-sm:text-xs font-bold text-warn">· {t(`away.${personById.get(id)!.away}`)}</span> : null}
                <button type="button" aria-label={t("case.remove")} onClick={() => setExtra(extra.filter((x) => x !== id))} className="h-6 w-6 cursor-pointer rounded-full hover:bg-white">
                  ×
                </button>
              </span>
            ))}
            <select
              className={cn(inputCls, "!h-9 max-w-[220px] !rounded-full text-[13px]")}
              value=""
              aria-label={t("log.addPerson")}
              onChange={(e) => e.target.value && setExtra([...extra, e.target.value])}
            >
              <option value="">+ {t("log.addPerson")}</option>
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.roleName}
                  {p.away ? ` · ${t(`away.${p.away}`)}` : ""}
                </option>
              ))}
            </select>
          </div>
          {awayCount ? (
            <span className="text-[13px] font-semibold text-warn">
              ⚠ {t("away.warn")}
              {urgent ? ` ${urgent}` : ""}
            </span>
          ) : null}
        </Group>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-canvas p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]" checked={callback} onChange={(e) => setCallback(e.target.checked)} />
          <span className="flex flex-col">
            <span className="font-bold">{t("log.callback")}</span>
            <span className="text-xs text-muted">{t("log.callbackHint")}</span>
          </span>
        </label>

        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => router.back()}>
            {t("log.cancel")}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {t("log.create")}
          </Button>
        </div>
      </Card>

      <div className="flex flex-col gap-4">
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("log.slaCard")}</h2>
          <Pill tone={severity} className="self-start">
            {t(`enums.severity.${severity}`)}
          </Pill>
          {(
            [
              [t("log.slaDone"), doneDays, due.resolveDueAt],
            ] as const
          ).map(([label, days, date]) => (
            <div key={label} className="flex flex-col gap-0.5 rounded-xl bg-canvas p-3">
              <span className="text-[13px] font-bold">{label}</span>
              <span className="text-xs text-muted">{t("log.within", { n: days })}</span>
              <span className="text-sm font-extrabold" suppressHydrationWarning>
                {t("log.due")} {fmtDate(date, locale)}
              </span>
            </div>
          ))}
        </Card>
        {dups.length ? (
          <Card className="flex flex-col gap-2 !bg-warn-soft">
            <h2 className="m-0 text-base font-extrabold text-warn">{t("log.dup")}</h2>
            <span className="text-[13px] text-warn">{t("log.dupText")}</span>
            {dups.map((d) => (
              <div key={d.code} className="flex flex-col gap-1.5 rounded-xl bg-white p-3">
                {canOpenCase ? (
                  <Link href={`/complaints/${d.code}`} target="_blank" className="text-sm font-bold text-warn underline">
                    {d.code} · {d.branchName} · {fmtDate(d.createdAt, locale)}
                  </Link>
                ) : (
                  <span className="text-sm font-bold text-warn">
                    {d.code} · {d.branchName} · {fmtDate(d.createdAt, locale)}
                  </span>
                )}
                {d.canMerge ? (
                  <Button size="sm" className="self-start" disabled={pending} onClick={() => merge(d.code!)}>
                    {t("log.addTo")}
                  </Button>
                ) : null}
              </div>
            ))}
            <Button variant="outline" size="sm" className="self-start" onClick={() => setDups([])}>
              {t("log.notSame")}
            </Button>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
