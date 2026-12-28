"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import { ErrorNote, Field, Pill, btnCls, cn, inputCls } from "@/components/ui";
import { SearchSelect } from "@/components/search-select";
import { useI18n } from "@/i18n/client";
import { monthLabel } from "@/lib/period";
import { ASPECT_NAMES, SURVEY_TAGS, aspectColors } from "@/lib/survey";
import { runWorkbookSync, type BookProgress } from "@/lib/survey-sync-client";
import {
  connectSurveySheetAction,
  connectWorkbookAction,
  deleteSurveyBatchAction,
  disconnectWorkbookAction,
  nameTabAction,
  syncSurveySheetAction,
  tagSurveyAction,
} from "@/server/actions/surveys";

type ImportResult = { ok: true; imported: number; known: number; skipped: number; noTime: number; unknown: string[]; months: Record<string, number> } | { ok: false; error: string };

/** What one request can carry. */
const MAX_SENT = 4_000_000;

/** Sends the file packed: a year of answers is too large for one request otherwise. */
async function sendCsv(file: File): Promise<ImportResult> {
  const packed = typeof CompressionStream === "function";
  const body = packed ? await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob() : file;
  if (body.size > MAX_SENT) return { ok: false, error: "survey.errFile" };
  const form = new FormData();
  form.append("file", body, file.name);
  if (packed) form.append("packed", "gzip");
  const res = await fetch("/api/surveys/import", { method: "POST", body: form }).catch(() => null);
  return (await res?.json().catch(() => null)) ?? { ok: false, error: res ? "common.failed" : "common.offline" };
}

export function SurveyImport() {
  const { t, locale } = useI18n();
  const router = useRouter();
  // A plain state: in a transition the form would stay as it was until the page has been refreshed.
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const run = async () => {
    if (!file) return;
    setBusy(true);
    const res = await sendCsv(file);
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
    const num = (n: number) => n.toLocaleString(locale === "id" ? "id-ID" : "en-US");
    // Month by month, so dates that were read the wrong way round are noticed.
    const months = Object.entries(res.months).map(([m, n]) => `${monthLabel(m, locale, true)} ${m.slice(0, 4)}: ${num(n)}`);
    setMsg({
      ok: true,
      text: [
        t("survey.imported", { n: num(res.imported) }) + (months.length ? ` (${months.join(" · ")})` : ""),
        res.known ? t("survey.importKnown", { n: num(res.known) }) : "",
        res.noTime ? t("survey.importNoTime", { n: num(res.noTime) }) : "",
        res.skipped ? t("survey.importSkipped", { n: num(res.skipped) }) : "",
        res.unknown.length ? t("survey.unknownBranches", { list: res.unknown.join(", ") }) : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
    setFile(null);
    if (input.current) input.current.value = "";
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          ref={input}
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
          {busy ? t("common.saving") : t("survey.importBtn")}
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
              if (!window.confirm(t("survey.confirmDelete", { file: b.fileName, n: b.rowCount }))) return;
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
export type BookItem = {
  id: string;
  title: string;
  total: number;
  saved: string;
  status: string;
  error: string;
  pending: number;
  unknown: { name: string; months: string }[];
};
type Msg = { ok: boolean; text: string } | null;

/**
 * Google Sheets connections of the survey form: spreadsheets with one tab per branch and month (read
 * with the connected Google account), and single sheets by public link (one shared, with a branch
 * column, and/or one per branch). Disconnecting never removes answers.
 */
export function SheetConnect({
  canManage,
  sheets,
  books,
  account,
  branches,
  stale,
  booksStale,
}: {
  canManage: boolean;
  sheets: SheetItem[];
  books: BookItem[];
  account: { connected: boolean; email: string | null; canConnect: boolean };
  branches: { id: string; name: string }[];
  stale: boolean;
  booksStale: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [branchId, setBranchId] = useState("");
  const [v, setV] = useState("");
  const [book, setBook] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [progress, setProgress] = useState<BookProgress | null>(null);
  const ran = useRef(false);
  // Not a transition: React would hold back the progress until the reading is done.
  const start = (work: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    void work()
      .catch(() => setMsg({ ok: false, text: t("common.failed") }))
      .finally(() => {
        setBusy(false);
        setProgress(null);
      });
  };

  const read = async (mode: "auto" | "full" | "rest", already = 0): Promise<Msg> => {
    setProgress({ added: 0, updated: 0, left: 0, error: null });
    const r = await runWorkbookSync(mode, setProgress);
    setProgress(null);
    return r.error ? { ok: false, text: t(r.error) } : { ok: true, text: t(r.left ? "survey.bookPartly" : "survey.bookDone", { n: r.added + already, u: r.updated, left: r.left }) };
  };

  useEffect(() => {
    if (ran.current || !((sheets.length && stale) || booksStale)) return;
    ran.current = true;
    if (sheets.length && stale) {
      void syncSurveySheetAction(false).then((res) => {
        if (res.ok && res.added) router.refresh();
      });
    }
    if (booksStale) {
      void runWorkbookSync("auto", setProgress).then((r) => {
        setProgress(null);
        if (r.added || r.updated || r.error) router.refresh();
      });
    }
  }, [sheets.length, stale, booksStale, router]);

  const sync = () =>
    start(async () => {
      let added = 0;
      if (sheets.length) {
        const res = await syncSurveySheetAction(true);
        if (!res.ok) setMsg({ ok: false, text: t(res.error) });
        else added = res.added;
        if (!books.length && res.ok) setMsg({ ok: true, text: t("survey.sheetAdded", { n: res.added }) });
      }
      if (books.length) setMsg(await read("full", added));
      router.refresh();
    });
  const connect = (url: string, branch: string | null) => {
    if (!url && !window.confirm(t("survey.sheetOffConfirm"))) return;
    start(async () => {
      const res = await connectSurveySheetAction(url, branch);
      setMsg(res.ok ? { ok: true, text: url.trim() ? t("survey.sheetAdded", { n: res.added }) : t("survey.sheetOff") } : { ok: false, text: t(res.error) });
      if (res.ok) {
        setV("");
        router.refresh();
      }
    });
  };
  const connectBook = () =>
    start(async () => {
      setProgress({ added: 0, updated: 0, left: 0, error: null });
      const res = await connectWorkbookAction(book);
      setProgress(null);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      setBook("");
      setMsg(res.left ? await read("rest", res.added) : { ok: true, text: t("survey.bookDone", { n: res.added, u: 0 }) });
      router.refresh();
    });
  const disconnectBook = (b: BookItem) => {
    if (!window.confirm(t("survey.bookOffConfirm", { title: b.title, saved: b.saved }))) return;
    start(async () => {
      const res = await disconnectWorkbookAction(b.id);
      setMsg(res.ok ? { ok: true, text: t("survey.bookOff", { title: b.title, saved: b.saved }) } : { ok: false, text: t(res.error) });
      router.refresh();
    });
  };
  const nameTab = (name: string, target: string) =>
    start(async () => {
      const res = await nameTabAction(name, target);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      if (target !== "skip") setMsg(await read("rest"));
      router.refresh();
    });

  const working = busy || progress !== null;
  return (
    <div className="flex flex-col gap-2.5">
      {books.length ? (
        <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0">
          {books.map((b) => (
            <li key={b.id} className="flex flex-col gap-1.5 px-3 py-2.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <a href={`https://docs.google.com/spreadsheets/d/${b.id}`} target="_blank" rel="noreferrer" className="font-bold text-brand-dark hover:underline">
                  {b.title}
                </a>
                <Pill tone={b.error ? "breach" : "ok"}>{b.error ? t("survey.sheetError") : t("survey.sheetOn")}</Pill>
                <span className="font-semibold">{b.saved}</span>
                <span className="text-muted">{b.status}</span>
                {canManage ? (
                  <button type="button" className={btnCls("ghost", "sm") + " ml-auto"} disabled={working} onClick={() => disconnectBook(b)}>
                    {t("survey.sheetDisconnect")}
                  </button>
                ) : null}
              </div>
              {b.error ? <span className="text-xs font-semibold text-special">{t(b.error)}</span> : null}
              {b.unknown.length ? (
                <div className="flex flex-col gap-2 rounded-lg bg-warn-soft p-2.5">
                  <span className="text-xs font-semibold">{t("survey.bookUnknown")}</span>
                  {b.unknown.map((u) => (
                    <div key={u.name} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-40 font-bold">
                        {u.name} <span className="font-normal text-muted">({u.months})</span>
                      </span>
                      {canManage ? (
                        <>
                          <SearchSelect
                            className="w-60"
                            label={`${t("common.branch")}: ${u.name}`}
                            value=""
                            onChange={(id) => id && nameTab(u.name, id)}
                            placeholder={t("survey.bookPick")}
                            options={branches.map((x) => ({ value: x.id, label: x.name }))}
                          />
                          <button type="button" className={btnCls("ghost", "sm")} disabled={working} onClick={() => nameTab(u.name, "skip")}>
                            {t("survey.bookSkip")}
                          </button>
                        </>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {sheets.length ? (
        <div className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {sheets.map((s) => (
            <div key={s.branchId ?? "shared"} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-[13px]">
              <span className="font-bold">{s.name}</span>
              <Pill tone={s.error ? "breach" : "ok"}>{s.error ? t("survey.sheetError") : t("survey.sheetOn")}</Pill>
              <span className="text-muted">{s.status}</span>
              {s.error ? <span className="w-full text-xs font-semibold text-special">{t(s.error)}</span> : null}
              {canManage ? (
                <button type="button" className={btnCls("ghost", "sm") + " ml-auto"} disabled={working} onClick={() => connect("", s.branchId)}>
                  {t("survey.sheetDisconnect")}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {sheets.length || books.length ? (
        <button type="button" className={btnCls("outline", "sm") + " self-start"} disabled={working} onClick={sync}>
          {working ? t("common.loading") : t("survey.sheetSync")}
        </button>
      ) : null}
      <div role="status">
        {progress ? <span className="text-[13px] font-semibold text-soft">{progress.left ? t("survey.bookReading", { n: progress.added, left: progress.left }) : t("survey.bookStart")}</span> : null}
      </div>
      {msg ? msg.ok ? <span className="text-[13px] font-semibold text-ok">{msg.text}</span> : <ErrorNote>{msg.text}</ErrorNote> : null}
      {canManage ? (
        <div className="flex flex-col gap-2 rounded-xl bg-canvas p-3">
          <span className="text-[13px] font-bold">{t("survey.bookAdd")}</span>
          {account.connected ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  className={inputCls + " min-w-0 flex-1"}
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  aria-label={t("survey.sheetUrl")}
                  value={book}
                  onChange={(e) => (setBook(e.target.value), setMsg(null))}
                />
                <button type="button" className={btnCls("primary", "sm")} disabled={working || !book.trim()} onClick={connectBook}>
                  {t("survey.sheetConnect")}
                </button>
              </div>
              <span className="text-xs text-muted">{t("survey.bookHint", { email: account.email ?? "Google" })}</span>
            </>
          ) : (
            <span className="text-[13px] text-soft">
              {t("survey.bookNoAccount")}{" "}
              {account.canConnect ? (
                <Link href="/master/integrations#sheets" className="font-bold text-brand-dark hover:underline">
                  {t("survey.bookGoConnect")}
                </Link>
              ) : (
                t("survey.bookAskIt")
              )}
            </span>
          )}
          <details>
            <summary className="cursor-pointer text-[13px] font-bold text-soft">{t("survey.sheetAdd")}</summary>
            <div className="mt-2 flex flex-col gap-2">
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
                <button type="button" className={btnCls("outline", "sm")} disabled={working || !v.trim()} onClick={() => connect(v, branchId || null)}>
                  {t("survey.sheetConnect")}
                </button>
              </div>
              <span className="text-xs text-muted">{t("survey.sheetBranchHint")}</span>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
