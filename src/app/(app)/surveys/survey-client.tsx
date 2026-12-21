"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import { ErrorNote, Field, Pill, btnCls, cn, inputCls } from "@/components/ui";
import { SearchSelect } from "@/components/search-select";
import { useI18n } from "@/i18n/client";
import { ASPECT_NAMES, SURVEY_TAGS, aspectColors } from "@/lib/survey";
import {
  connectSurveySheetAction,
  deleteSurveyBatchAction,
  importSurveyAction,
  syncSurveySheetAction,
  tagSurveyAction,
} from "@/server/actions/surveys";

export function SurveyImport({ month, monthText }: { month: string; monthText: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const run = () => {
    if (!file) return;
    start(async () => {
      const text = await file.text();
      const res = await importSurveyAction(month, file.name, text);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      setMsg({
        ok: true,
        text: t("survey.imported", { n: res.imported, skip: res.skipped }) + (res.unknown.length ? ` ${t("survey.unknownBranches", { list: res.unknown.join(", ") })}` : ""),
      });
      setFile(null);
      router.refresh();
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label={t("survey.file")}
          className="max-w-full text-sm file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-chip file:px-4 file:py-2 file:font-bold"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setMsg(null);
          }}
        />
        <button type="button" className={btnCls("primary", "sm")} disabled={!file || busy} onClick={run}>
          {busy ? t("common.saving") : t("survey.importBtn", { month: monthText })}
        </button>
      </div>
      {msg ? msg.ok ? <span className="text-[13px] font-semibold text-ok">{msg.text}</span> : <ErrorNote>{msg.text}</ErrorNote> : null}
    </div>
  );
}

export function BatchList({ batches }: { batches: { id: string; fileName: string; rowCount: number; meta: string }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 border-t border-line p-0 pt-3">
      {batches.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-bold">{b.fileName}</span>
          <span className="text-muted">
            {t("survey.rows", { n: b.rowCount })} · {b.meta}
          </span>
          <button
            type="button"
            disabled={busy}
            className={btnCls("ghost", "sm") + " ml-auto"}
            onClick={() => {
              if (!window.confirm(t("survey.confirmDelete"))) return;
              start(async () => {
                await deleteSurveyBatchAction(b.id);
                router.refresh();
              });
            }}
          >
            {t("common.delete")}
          </button>
        </li>
      ))}
    </ul>
  );
}

export type ResponseItem = {
  id: string;
  when: string;
  /** Score per survey unit key; null when the unit was not asked. */
  scores: (number | null)[];
  low: boolean;
  doctor: string;
  comment: string;
  name: string;
  phone: string;
  tag: string;
  aspect: string;
  mentioned: string;
  complaintCode: string | null;
};

const scoreCls = (v: number | null) => (v === null ? "text-muted" : v <= 3 ? "bg-special-soft font-bold text-special" : "");

/** Survey answers of one branch as a table (as in the Google Form sheet); a click opens the labelling row. */
export function ResponseTable({ units, items, canManage, canRaise }: { units: string[]; items: ResponseItem[]; canManage: boolean; canRaise: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const cols = units.length + 3 + (canManage ? 1 : 0);
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[1320px] border-collapse text-[13px]">
        <thead>
          <tr className="bg-[#4B2A82] text-left text-xs text-white">
            <th className="px-2.5 py-2.5 font-bold">Timestamp</th>
            {units.map((u) => (
              <th key={u} className="px-1.5 py-2.5 text-center font-bold">
                {u}
              </th>
            ))}
            <th className="min-w-40 px-2.5 py-2.5 font-bold">{t("survey.cDoctor")}</th>
            <th className="min-w-64 px-2.5 py-2.5 font-bold">{t("survey.cComment")}</th>
            {canManage ? <th className="min-w-48 px-2.5 py-2.5 font-bold">{t("survey.cLabel")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <Fragment key={r.id}>
              <tr
                className={cn("border-b border-[#EEF4F5] align-top", canManage && "cursor-pointer hover:bg-[#F7FBFC]", open === r.id && "bg-[#F2F8F9]")}
                onClick={canManage ? () => setOpen(open === r.id ? null : r.id) : undefined}
                aria-expanded={canManage ? open === r.id : undefined}
              >
                <td className="px-2.5 py-2.5 whitespace-nowrap text-soft">{r.when}</td>
                {r.scores.map((v, i) => (
                  <td key={i} className={cn("px-1.5 py-2.5 text-center", scoreCls(v))}>
                    {v ?? "—"}
                  </td>
                ))}
                <td className="px-2.5 py-2.5">{r.doctor || "—"}</td>
                <td className="px-2.5 py-2.5 whitespace-pre-wrap">{r.comment || "—"}</td>
                {canManage ? (
                  <td className="px-2.5 py-2.5">
                    <span className="flex flex-wrap gap-1">
                      {r.complaintCode ? <Pill tone="special">{r.complaintCode}</Pill> : null}
                      {r.tag ? <Pill tone={r.tag.startsWith("apr") ? "ok" : r.tag.startsWith("msk") ? "warn" : "neutral"}>{t(`survey.tags.${r.tag}`)}</Pill> : null}
                      {r.aspect ? (
                        <span className="rounded-full px-2 py-0.5 text-xs font-bold" style={aspectColors(r.aspect)}>
                          {r.aspect}
                        </span>
                      ) : null}
                      {!r.tag && !r.complaintCode ? <span className={cn("text-xs font-bold", r.low ? "text-special" : "text-muted")}>{r.low ? t("survey.needsReview") : t("survey.noTag")}</span> : null}
                    </span>
                  </td>
                ) : null}
              </tr>
              {canManage && open === r.id ? (
                <tr className="border-b border-line bg-[#F2F8F9]">
                  <td colSpan={cols} className="px-3 py-3">
                    <ResponseEditor item={r} canRaise={canRaise} onDone={() => setOpen(null)} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResponseEditor({ item, canRaise, onDone }: { item: ResponseItem; canRaise: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [tag, setTag] = useState(item.tag);
  const [aspect, setAspect] = useState(item.aspect);
  const [mentioned, setMentioned] = useState(item.mentioned);
  const [err, setErr] = useState("");
  const labelled = tag.startsWith("apr") || tag.startsWith("msk");
  const dirty = tag !== item.tag || aspect !== item.aspect || mentioned !== item.mentioned;
  const save = () =>
    start(async () => {
      const res = await tagSurveyAction(item.id, tag, mentioned, labelled ? aspect : "");
      setErr(res.ok ? "" : t(res.error));
      if (res.ok) {
        router.refresh();
        onDone();
      }
    });
  return (
    // Stays in view when the wide table is scrolled sideways.
    <div className="sticky left-3 flex max-w-[min(640px,calc(100vw-5.4rem))] flex-col gap-3">
      {item.name || item.phone ? (
        <span className="text-xs text-muted">
          {t("survey.giveaway")}: {[item.name, item.phone].filter(Boolean).join(" · ")}
        </span>
      ) : null}
      <div className="grid gap-3 md:grid-cols-[220px_1fr]">
        <Field label={t("survey.tag")}>
          <select className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t("survey.noTag")}</option>
            {SURVEY_TAGS.map((k) => (
              <option key={k} value={k}>
                {t(`survey.tags.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        {labelled ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold">{t("survey.aspect")}</span>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("survey.aspect")}>
              {ASPECT_NAMES.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={aspect === a}
                  onClick={() => setAspect(aspect === a ? "" : a)}
                  className={cn("cursor-pointer rounded-full px-2.5 py-1 text-xs font-bold ring-offset-1 transition", aspect === a ? "ring-2 ring-brand" : "opacity-80 hover:opacity-100")}
                  style={aspectColors(a)}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {tag.startsWith("apr") ? (
        <Field label={t("survey.mention")}>
          <input className={inputCls + " max-w-sm"} placeholder={t("survey.mentionPh")} value={mentioned} onChange={(e) => setMentioned(e.target.value)} />
        </Field>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnCls("primary", "sm")} disabled={busy || !dirty} onClick={save}>
          {t("common.save")}
        </button>
        <button type="button" className={btnCls("ghost", "sm")} onClick={onDone}>
          {t("common.cancel")}
        </button>
        {item.complaintCode ? (
          <Link href={`/complaints/${item.complaintCode}`}>
            <Pill tone="special">{item.complaintCode}</Pill>
          </Link>
        ) : canRaise ? (
          // Any answer can be raised: good scores may still come with a complaint in the comment.
          // Goes through "Log a complaint" (pre-filled) so the case is checked before it is made.
          <Link href={`/complaints/new?from=survey:${item.id}`} className={btnCls("danger", "sm")}>
            {t("survey.raise")}
          </Link>
        ) : null}
      </div>
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </div>
  );
}

export type SheetItem = { branchId: string | null; name: string; url: string; status: string; error: string };

/**
 * Google Sheets connections of the survey form: one shared sheet (rows matched by the branch
 * column) and/or one sheet per branch (every row lands in that branch). Status, "sync now", and an
 * automatic sync when a connection is stale.
 */
export function SheetConnect({
  canManage,
  sheets,
  branches,
  stale,
}: {
  canManage: boolean;
  sheets: SheetItem[];
  branches: { id: string; name: string }[];
  stale: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [branchId, setBranchId] = useState("");
  const [v, setV] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (!sheets.length || !stale || ran.current) return;
    ran.current = true;
    void syncSurveySheetAction(false).then((res) => {
      if (res.ok && res.added) router.refresh();
    });
  }, [sheets.length, stale, router]);
  const sync = () =>
    start(async () => {
      const res = await syncSurveySheetAction(true);
      setMsg(res.ok ? { ok: true, text: t("survey.sheetAdded", { n: res.added }) } : { ok: false, text: t(res.error) });
      router.refresh();
    });
  const connect = (url: string, branch: string | null) =>
    start(async () => {
      const res = await connectSurveySheetAction(url, branch);
      setMsg(res.ok ? { ok: true, text: url.trim() ? t("survey.sheetAdded", { n: res.added }) : t("survey.sheetOff") } : { ok: false, text: t(res.error) });
      if (res.ok) {
        setV("");
        router.refresh();
      }
    });
  return (
    <div className="flex flex-col gap-2.5">
      {sheets.length ? (
        <div className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {sheets.map((s) => (
            <div key={s.branchId ?? "shared"} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-[13px]">
              <span className="font-bold">{s.name}</span>
              <Pill tone={s.error ? "breach" : "ok"}>{s.error ? t("survey.sheetError") : t("survey.sheetOn")}</Pill>
              <span className="text-muted">{s.status}</span>
              {s.error ? <span className="w-full text-xs font-semibold text-special">{t(s.error)}</span> : null}
              {canManage ? (
                <button type="button" className={btnCls("ghost", "sm") + " ml-auto"} disabled={busy} onClick={() => connect("", s.branchId)}>
                  {t("survey.sheetDisconnect")}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {sheets.length ? (
        <button type="button" className={btnCls("outline", "sm") + " self-start"} disabled={busy} onClick={sync}>
          {busy ? t("common.loading") : t("survey.sheetSync")}
        </button>
      ) : null}
      {canManage ? (
        <div className="flex flex-col gap-2 rounded-xl bg-canvas p-3">
          <span className="text-[13px] font-bold">{t("survey.sheetAdd")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <SearchSelect
              className="w-64"
              label={t("common.branch")}
              value={branchId}
              onChange={setBranchId}
              allowEmpty
              emptyLabel={t("survey.sheetShared")}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
            <input
              type="url"
              className={inputCls + " min-w-0 flex-1"}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              aria-label={t("survey.sheetUrl")}
              value={v}
              onChange={(e) => (setV(e.target.value), setMsg(null))}
            />
            <button type="button" className={btnCls("primary", "sm")} disabled={busy || !v.trim()} onClick={() => connect(v, branchId || null)}>
              {t("survey.sheetConnect")}
            </button>
          </div>
          <span className="text-xs text-muted">{t("survey.sheetBranchHint")}</span>
        </div>
      ) : null}
      {msg ? msg.ok ? <span className="text-[13px] font-semibold text-ok">{msg.text}</span> : <ErrorNote>{msg.text}</ErrorNote> : null}
    </div>
  );
}
