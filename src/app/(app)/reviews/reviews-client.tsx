"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Avatar, ErrorNote, Field, Pill, btnCls, cn, inputCls, type Tone } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import type { ReviewStatus } from "@/lib/reviews";
import {
  ackReviewAction,
  addReviewAction,
  appreciateReviewAction,
  importReviewsAction,
  raiseReviewAction,
  replyReviewAction,
  unidReviewAction,
} from "@/server/actions/reviews";

export type ReviewItem = {
  id: string;
  author: string;
  rating: number;
  text: string;
  branch: string;
  when: string;
  reply: string;
  replyWhen: string;
  status: ReviewStatus;
  complaintCode: string | null;
  ack: { rcp: string; mention: string } | null;
  unidentified: boolean;
  unidStatus: "not" | "rep" | "noowner";
  mapsUrl: string | null;
};

const STATUS_TONE: Record<ReviewStatus, Tone> = { case: "special", apr: "ok", noreply: "warn", replied: "neutral", notext: "mild", acked: "neutral" };

function Stars({ n }: { n: number }) {
  return (
    <span aria-label={`${n} ★`} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill={i <= n ? "#F2B630" : "#D5DEE1"}>
          <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
        </svg>
      ))}
    </span>
  );
}

export function ReviewCard({ item, canEdit, canRaise }: { item: ReviewItem; canEdit: boolean; canRaise: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<"reply" | "ack" | null>(null);
  const [draft, setDraft] = useState("");
  const [rcp, setRcp] = useState("");
  const [mention, setMention] = useState("");
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return setErr(t(res.error ?? "common.failed"));
      setErr("");
      setOpen(null);
      router.refresh();
    });
  const unidLabel = item.unidStatus === "rep" ? t("reviews.unid.rep") : item.unidStatus === "noowner" ? t("reviews.unid.noowner") : t("reviews.unid.not");
  return (
    <article className="flex flex-col gap-2.5 rounded-2xl border border-line p-4">
      <header className="flex flex-wrap items-center gap-2.5">
        <Avatar name={item.author} size={40} />
        <div className="flex min-w-0 flex-col">
          <span className="font-bold">{item.author}</span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Stars n={item.rating} /> · {item.branch} · {item.when}
          </span>
        </div>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {item.unidentified ? <Pill tone={item.unidStatus === "rep" ? "ok" : item.unidStatus === "noowner" ? "neutral" : "breach"}>{unidLabel}</Pill> : null}
          {item.complaintCode ? (
            <Link href={`/complaints/${item.complaintCode}`}>
              <Pill tone="special">{item.complaintCode}</Pill>
            </Link>
          ) : (
            <Pill tone={STATUS_TONE[item.status]}>{t(`reviews.st.${item.status}`)}</Pill>
          )}
        </span>
      </header>
      {item.text ? <p className="m-0 text-sm whitespace-pre-wrap">{item.text}</p> : <p className="m-0 text-[13px] text-muted">{t("reviews.noText")}</p>}
      {item.reply ? (
        <div className="rounded-xl bg-[#F2F8F9] px-3.5 py-2.5 text-[13px]">
          <span className="font-bold">{t("reviews.ownerReply")}</span>
          {item.replyWhen ? <span className="text-muted"> · {item.replyWhen}</span> : null}
          <p className="m-0 mt-1 whitespace-pre-wrap">{item.reply}</p>
        </div>
      ) : null}
      {item.ack ? (
        <span className="text-xs text-muted">
          {t("reviews.ackBy")}: {item.ack.rcp}
          {item.ack.mention ? ` · ${t("survey.mention")}: ${item.ack.mention}` : ""}
        </span>
      ) : null}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          {item.text && !item.reply ? (
            <button type="button" className={btnCls("primary", "sm")} onClick={() => setOpen(open === "reply" ? null : "reply")}>
              {t("reviews.reply")}
            </button>
          ) : null}
          {!item.ack ? (
            <button type="button" className={btnCls("outline", "sm")} onClick={() => setOpen(open === "ack" ? null : "ack")}>
              Acknowledge
            </button>
          ) : null}
          {!item.complaintCode && item.rating <= 3 && canRaise ? (
            <button type="button" className={btnCls("danger", "sm")} disabled={busy} onClick={() => run(() => raiseReviewAction(item.id))}>
              {t("survey.raise")}
            </button>
          ) : null}
          {!item.complaintCode && item.status !== "apr" && item.rating >= 4 && item.text ? (
            <button type="button" className={btnCls("ghost", "sm")} disabled={busy} onClick={() => run(() => appreciateReviewAction(item.id))}>
              {t("reviews.markApr")}
            </button>
          ) : null}
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-soft">
            <input type="checkbox" checked={item.unidentified} disabled={busy} onChange={(e) => run(() => unidReviewAction(item.id, e.target.checked, item.unidStatus))} />
            Unidentified
          </label>
          {item.unidentified ? (
            <select
              className={inputCls + " !h-9 !w-auto"}
              aria-label={t("reviews.unidStatus")}
              value={item.unidStatus}
              disabled={busy}
              onChange={(e) => run(() => unidReviewAction(item.id, true, e.target.value))}
            >
              {(["not", "rep", "noowner"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`reviews.unid.${k}`)}
                </option>
              ))}
            </select>
          ) : null}
          {item.mapsUrl ? (
            <a href={item.mapsUrl} target="_blank" rel="noopener noreferrer" className={btnCls("ghost", "sm") + " ml-auto"}>
              {t("reviews.openMaps")}
            </a>
          ) : null}
        </div>
      ) : null}
      {open === "reply" ? (
        <div className="flex flex-col gap-2">
          <textarea className={cn(inputCls, "!h-24 py-2")} placeholder={t("reviews.replyPh")} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnCls("ghost", "sm")} onClick={() => setDraft(t("reviews.tplText", { name: item.author }))}>
              {t("reviews.template")}
            </button>
            <span className="text-xs text-muted">{t("reviews.publicNote")}</span>
            <button type="button" className={btnCls("primary", "sm") + " ml-auto"} disabled={busy || !draft.trim()} onClick={() => run(() => replyReviewAction(item.id, draft))}>
              {t("reviews.saveReply")}
            </button>
          </div>
        </div>
      ) : null}
      {open === "ack" ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label={t("reviews.rcpName")} required>
            <input className={inputCls} placeholder={t("reviews.rcpPh")} value={rcp} onChange={(e) => setRcp(e.target.value)} />
          </Field>
          <Field label={t("survey.mention")}>
            <input className={inputCls} placeholder={t("reviews.menPh")} value={mention} onChange={(e) => setMention(e.target.value)} />
          </Field>
          <button type="button" className={btnCls("primary")} disabled={busy || !rcp.trim()} onClick={() => run(() => ackReviewAction(item.id, rcp, mention))}>
            {t("common.save")}
          </button>
        </div>
      ) : null}
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </article>
  );
}

export function ReviewImport() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const [auto, setAuto] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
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
        <button
          type="button"
          className={btnCls("primary", "sm")}
          disabled={!file || busy}
          onClick={() =>
            file &&
            start(async () => {
              const res = await importReviewsAction(file.name, await file.text(), auto);
              if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
              setMsg({
                ok: true,
                text: t("reviews.imported", { n: res.imported, skip: res.skipped, raised: res.raised }) + (res.unknown.length ? ` ${t("survey.unknownBranches", { list: res.unknown.join(", ") })}` : ""),
              });
              setFile(null);
              router.refresh();
            })
          }
        >
          {busy ? t("common.saving") : t("reviews.importBtn")}
        </button>
      </div>
      <label className="inline-flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        {t("reviews.autoRaise")}
      </label>
      {msg ? msg.ok ? <span className="text-[13px] font-semibold text-ok">{msg.text}</span> : <ErrorNote>{msg.text}</ErrorNote> : null}
    </div>
  );
}

export function AddReview({ branches, today }: { branches: { id: string; name: string }[]; today: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const empty = { branchId: branches[0]?.id ?? "", author: "", rating: 5, text: "", date: today, autoRaise: true };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((c) => ({ ...c, [k]: v }));
    setDone(false);
  };
  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label={t("common.branch")} required>
          <select className={inputCls} value={f.branchId} onChange={(e) => set("branchId", e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("reviews.author")} required>
          <input className={inputCls} value={f.author} onChange={(e) => set("author", e.target.value)} />
        </Field>
        <Field label={t("reviews.stars")} required>
          <select className={inputCls} value={f.rating} onChange={(e) => set("rating", Number(e.target.value))}>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} ★
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("reviews.date")} required>
          <input className={inputCls} type="date" max={today} value={f.date} onChange={(e) => set("date", e.target.value)} />
        </Field>
      </div>
      <Field label={t("reviews.text")}>
        <textarea className={cn(inputCls, "!h-20 py-2")} value={f.text} onChange={(e) => set("text", e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={f.autoRaise} onChange={(e) => set("autoRaise", e.target.checked)} />
          {t("reviews.autoRaise")}
        </label>
        {done ? <span className="text-[13px] font-semibold text-ok">{t("common.saved")}</span> : null}
        <button
          type="button"
          className={btnCls("primary", "sm") + " ml-auto"}
          disabled={busy || !f.author.trim() || !f.branchId}
          onClick={() =>
            start(async () => {
              const res = await addReviewAction(f);
              if (!res.ok) return setErr(t(res.error));
              setErr("");
              setF({ ...empty, branchId: f.branchId });
              setDone(true);
              router.refresh();
            })
          }
        >
          {t("reviews.add")}
        </button>
      </div>
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </div>
  );
}
