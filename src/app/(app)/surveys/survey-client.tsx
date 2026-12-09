"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ErrorNote, Pill, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { SURVEY_TAGS } from "@/lib/survey";
import { deleteSurveyBatchAction, importSurveyAction, raiseSurveyAction, tagSurveyAction } from "@/server/actions/surveys";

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
  scores: { unit: string; v: number }[];
  low: boolean;
  doctor: string;
  comment: string;
  name: string;
  phone: string;
  tag: string;
  mentioned: string;
  complaintCode: string | null;
};

export function ResponseRow({ item, canManage, canRaise }: { item: ResponseItem; canManage: boolean; canRaise: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [tag, setTag] = useState(item.tag);
  const [mentioned, setMentioned] = useState(item.mentioned);
  const [err, setErr] = useState("");
  const dirty = tag !== item.tag || mentioned !== item.mentioned;
  const save = () =>
    start(async () => {
      const res = await tagSurveyAction(item.id, tag, mentioned);
      setErr(res.ok ? "" : t(res.error));
      if (res.ok) router.refresh();
    });
  const raise = () =>
    start(async () => {
      const res = await raiseSurveyAction(item.id);
      if (!res.ok) return setErr(t(res.error));
      router.push(`/complaints/${res.code}`);
    });
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border p-3", item.low ? "border-special/40 bg-special-soft/30" : "border-line")}>
      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
        <span className="mr-1 font-bold">{item.when}</span>
        {item.scores.map((s) => (
          <span key={s.unit} className={cn("rounded-full px-2 py-0.5 text-xs font-bold", s.v <= 3 ? "bg-special text-white" : s.v < 4.8 ? "bg-warn-soft text-warn" : "bg-chip text-soft")}>
            {s.unit} {s.v}
          </span>
        ))}
        {item.doctor ? <span className="text-xs text-muted">· {item.doctor}</span> : null}
      </div>
      {item.comment ? <p className="m-0 text-[13px] whitespace-pre-wrap">{item.comment}</p> : null}
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          {item.name || item.phone ? (
            <span className="text-xs text-muted">
              {t("survey.giveaway")}: {[item.name, item.phone].filter(Boolean).join(" · ")}
            </span>
          ) : null}
          <select className={inputCls + " !h-9 !w-auto"} aria-label={t("survey.tag")} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t("survey.noTag")}</option>
            {SURVEY_TAGS.map((k) => (
              <option key={k} value={k}>
                {t(`survey.tags.${k}`)}
              </option>
            ))}
          </select>
          {tag.startsWith("apr") ? (
            <input className={inputCls + " !h-9 !w-56"} placeholder={t("survey.mentionPh")} aria-label={t("survey.mention")} value={mentioned} onChange={(e) => setMentioned(e.target.value)} />
          ) : null}
          {dirty ? (
            <button type="button" className={btnCls("primary", "sm")} disabled={busy} onClick={save}>
              {t("common.save")}
            </button>
          ) : null}
          <span className="ml-auto">
            {item.complaintCode ? (
              <Link href={`/complaints/${item.complaintCode}`}>
                <Pill tone="special">{item.complaintCode}</Pill>
              </Link>
            ) : item.low && canRaise ? (
              <button type="button" className={btnCls("danger", "sm")} disabled={busy} onClick={raise}>
                {t("survey.raise")}
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </div>
  );
}
