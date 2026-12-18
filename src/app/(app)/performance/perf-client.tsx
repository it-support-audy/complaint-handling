"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { SearchSelect } from "@/components/search-select";
import { ErrorNote, Field, Modal, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { copyText } from "@/lib/clipboard";
import { SOP_KINDS } from "@/lib/raport";
import type { TaxNode } from "@/lib/taxonomy";
import {
  addSopAction,
  deleteSopAction,
  editVerificationAction,
  importSopAction,
  saveSamplesAction,
  savePerfNoteAction,
  verifyTaxonomyAction,
  type VerifyEditInput,
} from "@/server/actions/reports";

export function NoteInput({ userId, month, value }: { userId: string; month: string; value: string }) {
  const { t } = useI18n();
  const [v, setV] = useState(value);
  const [busy, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const save = () => {
    if (v.trim() === value.trim()) return;
    start(async () => {
      const res = await savePerfNoteAction(userId, month, v);
      setSaved(res.ok);
    });
  };
  return (
    <input
      className={cn(inputCls, "!h-9", saved && "border-brand")}
      placeholder={t("perf.notePh")}
      aria-label={t("perf.cNote")}
      value={v}
      disabled={busy}
      onChange={(e) => {
        setV(e.target.value);
        setSaved(false);
      }}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && save()}
    />
  );
}

export function VerifyButton({ complaintId }: { complaintId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button
      type="button"
      className={btnCls("primary", "sm")}
      disabled={busy}
      onClick={() =>
        start(async () => {
          await verifyTaxonomyAction(complaintId);
          router.refresh();
        })
      }
    >
      {t("perf.verify")}
    </button>
  );
}

const ddmmyyyy = (d: string) => d.split("-").reverse().join("/");

export function DailyReport({
  from,
  to,
  per,
  samples,
  filled,
  cases,
}: {
  from: string;
  to: string;
  per: string;
  /** Per Patrel: samples within the dates, and the month-to-date total ("dikirim"). */
  samples: { name: string; sample: number; acc: number }[];
  /** Survey answers received within the dates (Hasil survei). */
  filled: number;
  cases: { line: string; status: string }[];
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [greeting, setGreeting] = useState(t("perf.greetingDefault"));
  const [inc, setInc] = useState({ survey: true, cases: true, status: true });
  const [extra, setExtra] = useState("");
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const num = (n: number) => n.toLocaleString(locale === "id" ? "id-ID" : "en-US");
  const withSamples = samples.filter((s) => s.sample > 0 || s.acc > 0);
  const lines = [greeting, "", `Tanggal: ${ddmmyyyy(from)}${to !== from ? ` s/d ${ddmmyyyy(to)}` : ""}`];
  if (inc.survey) {
    lines.push(`Jumlah sample yang disurvey: ${num(samples.reduce((a, s) => a + s.sample, 0))}`, "");
    withSamples.forEach((s) => lines.push(`${s.name} ${num(s.sample)}/${num(s.acc)}`));
    lines.push("", `Jumlah pasien isi link survey: ${num(filled)}`);
  }
  lines.push(`Jumlah komplain: ${cases.length}`);
  if (inc.cases && cases.length) {
    lines.push("");
    cases.forEach((c, i) => lines.push(`${i + 1}. ${c.line}${inc.status ? ` - ${c.status}` : ""}`));
  }
  if (extra.trim()) lines.push("", "Informasi tambahan:", extra.trim());
  lines.push("", "Terima kasih.");
  const report = lines.join("\n");
  const go = (f: string, tt: string) => router.push(`/performance?${new URLSearchParams({ per, from: f, to: tt < f ? f : tt })}`);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2.5">
          <Field label={t("perf.from")}>
            <input type="date" className={inputCls} value={from} onChange={(e) => e.target.value && go(e.target.value, to)} />
          </Field>
          <Field label={t("perf.to")}>
            <input type="date" className={inputCls} value={to} min={from} onChange={(e) => e.target.value && go(from, e.target.value)} />
          </Field>
        </div>
        <Field label={t("perf.greeting")}>
          <textarea className={cn(inputCls, "!h-20 py-2")} value={greeting} onChange={(e) => (setGreeting(e.target.value), setCopied(false))} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold">{t("perf.include")}</span>
          {(["survey", "cases", "status"] as const).map((k) => (
            <label key={k} className="inline-flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={inc[k]} onChange={() => (setInc({ ...inc, [k]: !inc[k] }), setCopied(false))} />
              {t(`perf.incl.${k}`)}
            </label>
          ))}
        </div>
        <Field label={t("perf.extra")}>
          <textarea className={cn(inputCls, "!h-16 py-2")} placeholder={t("perf.extraPh")} value={extra} onChange={(e) => (setExtra(e.target.value), setCopied(false))} />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <pre ref={preRef} className="m-0 max-h-[420px] min-h-60 overflow-auto rounded-xl bg-[#F2F8F9] p-3.5 font-sans text-[13px] whitespace-pre-wrap">{report}</pre>
        <button
          type="button"
          className={btnCls(copied ? "outline" : "primary", "sm") + " self-end"}
          onClick={async () => {
            const done = await copyText(report);
            setCopied(done);
            setManual(!done);
            // Copy refused by the browser: select the text so it can be copied with Ctrl+C.
            if (!done && preRef.current) {
              const range = document.createRange();
              range.selectNodeContents(preRef.current);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
            }
          }}
        >
          {copied ? t("perf.copied") : t("perf.copy")}
        </button>
        {manual ? <span className="self-end text-xs text-muted">{t("perf.copyManual")}</span> : null}
      </div>
    </div>
  );
}

export function SampleTable({ day, canEdit, rows }: { day: string; canEdit: boolean; rows: { userId: string; name: string; sample: number; accBefore: number }[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [v, setV] = useState(rows);
  const [msg, setMsg] = useState("");
  const num = (n: number) => n.toLocaleString(locale === "id" ? "id-ID" : "en-US");
  const set = (i: number, n: string) => {
    setV((cur) => cur.map((r, j) => (j === i ? { ...r, sample: Math.max(0, Math.round(Number(n) || 0)) } : r)));
    setMsg("");
  };
  return (
    <div className="flex flex-col gap-2">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="px-1.5 py-2 font-bold">Patrel</th>
            <th className="px-1.5 py-2 text-center font-bold">{t("perf.sample")}</th>
            <th className="px-1.5 py-2 text-center font-bold">{t("perf.sentAcc")}</th>
          </tr>
        </thead>
        <tbody>
          {v.map((r, i) => (
            <tr key={r.userId} className="border-b border-[#EEF4F5]">
              <td className="px-1.5 py-1.5 font-semibold">{r.name}</td>
              <td className="px-1.5 py-1.5 text-center">
                {canEdit ? (
                  <input
                    type="number"
                    min={0}
                    aria-label={`${r.name} ${t("perf.sample")}`}
                    className="h-8 w-20 rounded-lg border border-line-strong px-2 text-center"
                    value={r.sample || ""}
                    placeholder="0"
                    onChange={(e) => set(i, e.target.value)}
                  />
                ) : (
                  num(r.sample)
                )}
              </td>
              <td className="px-1.5 py-1.5 text-center font-bold">{num(r.accBefore + r.sample)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit ? (
        <div className="flex items-center gap-2">
          {msg ? <span className="text-[13px] font-semibold text-ok">{msg}</span> : null}
          <button
            type="button"
            className={btnCls("primary", "sm") + " ml-auto"}
            disabled={busy}
            onClick={() =>
              start(async () => {
                const res = await saveSamplesAction(day, v.map(({ userId, sample }) => ({ userId, sample })));
                setMsg(res.ok ? t("common.saved") : t(res.error));
                router.refresh();
              })
            }
          >
            {t("common.save")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SopForm({ month, branches, doctors }: { month: string; branches: { id: string; name: string }[]; doctors: string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [f, setF] = useState({ month, branchId: branches[0]?.id ?? "", doctorName: "", kind: 0, amount: 0 });
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[150px_1fr_1fr_1fr_140px_auto] lg:items-end">
        <Field label={t("perf.sMonth")}>
          <input type="month" className={inputCls} value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} />
        </Field>
        <Field label={t("perf.sBranch")}>
          <select className={inputCls} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("perf.sDoctor")}>
          <input className={inputCls} list="sop-doctors" value={f.doctorName} onChange={(e) => setF({ ...f, doctorName: e.target.value })} />
          <datalist id="sop-doctors">
            {doctors.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
        <Field label={t("perf.sType")}>
          <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: Number(e.target.value) })}>
            {SOP_KINDS.map((k, i) => (
              <option key={k} value={i}>
                {t(`perf.sKinds.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("perf.sAmount")}>
          <input type="number" min={0} step={1000} className={inputCls} value={f.amount} onChange={(e) => setF({ ...f, amount: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </Field>
        <button
          type="button"
          className={btnCls("primary")}
          disabled={busy || !f.doctorName.trim() || !/^\d{4}-\d{2}$/.test(f.month)}
          onClick={() =>
            start(async () => {
              const res = await addSopAction(f);
              if (!res.ok) return setErr(t(res.error));
              setErr("");
              setF({ ...f, doctorName: "", amount: 0 });
              router.refresh();
            })
          }
        >
          {t("perf.sAdd")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-2.5">
        <span className="text-xs text-muted">{t("perf.sTpl")}</span>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label={t("perf.sImp")}
          disabled={busy}
          className="max-w-full text-sm file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-chip file:px-4 file:py-2 file:font-bold"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            start(async () => {
              const res = await importSopAction(await file.text());
              if (!res.ok) return setErr(t(res.error));
              setErr("");
              setMsg(t("perf.sImpd", { n: res.imported, skip: res.skipped }));
              router.refresh();
            });
          }}
        />
        {msg ? <span className="text-[13px] font-semibold text-ok">{msg}</span> : null}
      </div>
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </div>
  );
}

export function SopDelete({ id }: { id: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button
      type="button"
      className={btnCls("ghost", "sm")}
      disabled={busy}
      onClick={() => {
        if (!window.confirm(t("perf.confirmDelete"))) return;
        start(async () => {
          await deleteSopAction(id);
          router.refresh();
        });
      }}
    >
      {t("common.delete")}
    </button>
  );
}

type VerifyValues = { unitId: string; domainId: string; categoryId: string; treatmentId: string; subTreatmentId: string; contactedById: string };

/** "Ubah" in the verification queue: fix the taxonomy and who responded, without opening the case. */
export function EditVerification({
  complaintId,
  value,
  nodes,
  units,
  people,
}: {
  complaintId: string;
  value: VerifyValues;
  nodes: TaxNode[];
  units: { id: string; name: string }[];
  people: { id: string; name: string; hint?: string }[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<VerifyValues>(value);
  const [err, setErr] = useState("");
  const sorted = [...nodes].filter((n) => n.active || Object.values(value).includes(n.id)).sort((a, b) => a.position - b.position);
  const kids = (parentId: string | null) => (parentId === "" ? [] : sorted.filter((n) => n.parentId === parentId));
  const domains = kids(null);
  const categories = kids(f.domainId);
  const treatments = kids(f.categoryId);
  const subs = kids(f.treatmentId);
  const missing = !f.unitId || !f.domainId || !f.categoryId || (treatments.length > 0 && !f.treatmentId) || (subs.length > 0 && !f.subTreatmentId);
  const pick = (key: "domainId" | "categoryId" | "treatmentId" | "subTreatmentId", label: string, options: TaxNode[], reset: Partial<VerifyValues>) => (
    <Field label={label} required={options.length > 0}>
      <select className={inputCls} value={f[key]} disabled={options.length === 0} onChange={(e) => setF((cur) => ({ ...cur, ...reset, [key]: e.target.value }))}>
        <option value="">{t("common.pick")}</option>
        {options.map((n) => (
          <option key={n.id} value={n.id}>
            {n.label}
          </option>
        ))}
      </select>
    </Field>
  );
  const save = () =>
    start(async () => {
      const res = await editVerificationAction(complaintId, f satisfies VerifyEditInput);
      if (!res.ok) return setErr(t(res.error));
      setOpen(false);
      router.refresh();
    });
  return (
    <>
      <button type="button" className={btnCls("ghost", "sm")} onClick={() => (setF(value), setErr(""), setOpen(true))}>
        {t("perf.change")}
      </button>
      {open ? (
        // The button sits in a right-aligned, no-wrap table cell; the dialog must not inherit that.
        <div className="text-left whitespace-normal">
        <Modal title={t("perf.editTitle")} sub={t("perf.editSub")} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3">
            <Field label={t("case.unit")} required>
              <select className={inputCls} value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
                <option value="">{t("common.pick")}</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            {pick("domainId", t("case.domain"), domains, { categoryId: "", treatmentId: "", subTreatmentId: "" })}
            {pick("categoryId", t("case.fCat"), categories, { treatmentId: "", subTreatmentId: "" })}
            {pick("treatmentId", t("case.treatment"), treatments, { subTreatmentId: "" })}
            {pick("subTreatmentId", t("case.subTreatment"), subs, {})}
            <Field label={t("perf.responder")}>
              <SearchSelect
                label={t("perf.responder")}
                value={f.contactedById}
                onChange={(v) => setF({ ...f, contactedById: v })}
                options={people.map((p) => ({ value: p.id, label: p.name, hint: p.hint }))}
              />
            </Field>
            {err ? <ErrorNote>{err}</ErrorNote> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={btnCls("ghost")} onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </button>
              <button type="button" className={btnCls("primary")} disabled={busy || missing} onClick={save}>
                {t("common.save")}
              </button>
            </div>
          </div>
        </Modal>
        </div>
      ) : null}
    </>
  );
}
