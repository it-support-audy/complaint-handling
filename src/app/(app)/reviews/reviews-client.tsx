"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Avatar, Button, ErrorNote, Field, Modal, Pill, btnCls, cn, inputCls, type Tone } from "@/components/ui";
import { ShareBar } from "@/components/charts";
import { useI18n } from "@/i18n/client";
import { unfilled, type ReviewStatus, type replyState } from "@/lib/reviews";
import {
  ackReviewAction,
  appreciateReviewAction,
  importReviewsAction,
  replyReviewAction,
  sendReplyAction,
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
  replyState: ReturnType<typeof replyState>;
  /** The review came from Google and the connection works, so a reply can be sent from here. */
  onGoogle: boolean;
  status: ReviewStatus;
  complaintCode: string | null;
  ack: { mention: string; role: "staff" | "doctor" | null; rcp: string } | null;
  unidentified: boolean;
  unidStatus: "not" | "rep" | "noowner";
  mapsUrl: string | null;
};

const STATUS_TONE: Record<ReviewStatus, Tone> = { case: "special", apr: "ok", noreply: "warn", replied: "neutral", notext: "mild", acked: "neutral", reported: "ok" };

export type ReplyTemplate = { id: string; title: string; body: string };

/** Fills the reviewer's name ({name}, {nama}, [Nama] …) and the branch ({cabang}, [CABANG] …) into a template. */
const fillTemplate = (body: string, name: string, branch: string) =>
  body
    .replace(/\{\s*(name|nama)\s*\}|\[\s*(name|nama)[^\]]*\]/gi, () => name)
    .replace(/\{\s*(cabang|branch)\s*\}|\[\s*(cabang|branch)[^\]]*\]/gi, () => branch);

const REPLY_TONE = { unsent: "warn", pending: "neutral", rejected: "special" } as const;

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

export function ReviewCard({ item, canEdit, canRaise, templates }: { item: ReviewItem; canEdit: boolean; canRaise: boolean; templates: ReplyTemplate[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<"reply" | "ack" | null>(null);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [mention, setMention] = useState("");
  const [role, setRole] = useState<"" | "staff" | "doctor">("");
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return setErr(t(res.error ?? "common.failed"));
      setErr("");
      setOpen(null);
      setConfirming(false);
      router.refresh();
    });
  const replyTag = item.replyState === "unsent" || item.replyState === "pending" || item.replyState === "rejected" ? item.replyState : null;
  const resend = item.onGoogle && (replyTag === "unsent" || replyTag === "rejected");
  const missing = item.onGoogle ? unfilled(draft) : [];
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
          ) : item.status === "reported" ? null : (
            <Pill tone={STATUS_TONE[item.status]}>{t(`reviews.st.${item.status}`)}</Pill>
          )}
        </span>
      </header>
      {item.text ? <p className="m-0 text-sm whitespace-pre-wrap">{item.text}</p> : <p className="m-0 text-[13px] text-muted">{t("reviews.noText")}</p>}
      {item.reply ? (
        <div className="rounded-xl bg-[#F2F8F9] px-3.5 py-2.5 text-[13px]">
          <span className="font-bold">{t("reviews.ownerReply")}</span>
          {item.replyWhen ? <span className="text-muted"> · {item.replyWhen}</span> : null}
          {replyTag ? (
            <Pill tone={REPLY_TONE[replyTag]} className="ml-2">
              {t(`reviews.replySt.${replyTag}`)}
            </Pill>
          ) : null}
          <p className="m-0 mt-1 whitespace-pre-wrap">{item.reply}</p>
        </div>
      ) : null}
      {item.ack ? (
        <span className="text-xs text-muted">
          {t("reviews.ackDone")}
          {item.ack.role ? ` · ${t(`reviews.role.${item.ack.role}`)}` : ""}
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
          {resend ? (
            <button
              type="button"
              className={btnCls("primary", "sm")}
              onClick={() => {
                setErr("");
                setDraft(item.reply);
                setOpen(open === "reply" ? null : "reply");
              }}
            >
              {t(replyTag === "unsent" ? "reviews.checkSend" : "reviews.editSend")}
            </button>
          ) : null}
          {!item.ack ? (
            <button type="button" className={btnCls("outline", "sm")} onClick={() => setOpen(open === "ack" ? null : "ack")}>
              Acknowledge
            </button>
          ) : null}
          {!item.complaintCode && item.rating <= 3 && canRaise ? (
            <Link href={`/complaints/new?from=review:${item.id}`} className={btnCls("danger", "sm")}>
              {t("survey.raise")}
            </Link>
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
          {templates.length ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-muted">{t("reviews.template")}:</span>
              {templates.map((tpl) => (
                <button key={tpl.id} type="button" title={tpl.body.slice(0, 200)} className="cursor-pointer rounded-full bg-chip px-3 py-1.5 text-xs font-bold text-soft hover:bg-brand-soft hover:text-brand-dark" onClick={() => setDraft(fillTemplate(tpl.body, item.author, item.branch))}>
                  {tpl.title}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs text-muted">{t("reviews.noTemplates")}</span>
          )}
          <textarea className={cn(inputCls, "!h-24 py-2")} placeholder={t("reviews.replyPh")} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            {missing.length ? (
              <span role="alert" className="text-xs font-bold text-special">
                {t("reviews.send.unfilled", { list: missing.join(", ") })}
              </span>
            ) : (
              <span className="text-xs text-muted">{t(item.onGoogle ? "reviews.replyNote" : "reviews.publicNote")}</span>
            )}
            <button type="button" className={btnCls("ghost", "sm") + " ml-auto"} disabled={busy} onClick={() => (setOpen(null), setDraft(""))}>
              {t("common.cancel")}
            </button>
            {item.onGoogle ? (
              <button
                type="button"
                className={btnCls("primary", "sm")}
                disabled={busy || !draft.trim() || missing.length > 0}
                onClick={() => {
                  setErr("");
                  setConfirming(true);
                }}
              >
                {t("reviews.send.button")}
              </button>
            ) : (
              <button type="button" className={btnCls("primary", "sm")} disabled={busy || !draft.trim()} onClick={() => run(() => replyReviewAction(item.id, draft))}>
                {t("reviews.saveReply")}
              </button>
            )}
          </div>
        </div>
      ) : null}
      {open === "ack" ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_200px_auto] sm:items-end">
          <Field label={t("survey.mention")}>
            <input className={inputCls} placeholder={t("reviews.menPh")} value={mention} onChange={(e) => setMention(e.target.value)} />
          </Field>
          <Field label={t("reviews.roleLabel")}>
            <select className={inputCls} value={role} disabled={!mention.trim()} onChange={(e) => setRole(e.target.value as typeof role)}>
              <option value="">{t("common.pick")}</option>
              <option value="staff">{t("reviews.role.staff")}</option>
              <option value="doctor">{t("reviews.role.doctor")}</option>
            </select>
          </Field>
          <button type="button" className={btnCls("primary")} disabled={busy || (mention.trim() !== "" && !role)} onClick={() => run(() => ackReviewAction(item.id, mention, role))}>
            {t("common.save")}
          </button>
        </div>
      ) : null}
      {err && !confirming ? <ErrorNote>{err}</ErrorNote> : null}
      {confirming ? (
        <Modal title={t("reviews.send.title")} sub={t("reviews.send.sub", { author: item.author, branch: item.branch })} onClose={() => !busy && setConfirming(false)}>
          <div className="flex flex-col gap-4">
            <p className="m-0 max-h-[40vh] overflow-y-auto rounded-xl bg-canvas p-3 text-sm whitespace-pre-wrap">{draft.trim()}</p>
            <p className="m-0 text-sm">{t("reviews.send.text")}</p>
            <ErrorNote>{err}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </Button>
              <Button disabled={busy} onClick={() => run(() => sendReplyAction(item.id, draft))}>
                {t(busy ? "reviews.send.busy" : "reviews.send.yes")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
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

/** Keyword search over reviewer, review text, reply and mentioned name (kept in the URL). */
export function ReviewSearch({ value }: { value: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(value);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => {
      const p = new URLSearchParams(sp.toString());
      if (q.trim()) p.set("q", q.trim());
      else p.delete("q");
      router.replace(`${path}?${p.toString()}`, { scroll: false });
    }, 350);
    return () => clearTimeout(timer);
  }, [q, path, router, sp]);
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" aria-hidden="true">
        ⌕
      </span>
      <input type="search" className={cn(inputCls, "pl-9")} placeholder={t("reviews.searchPh")} aria-label={t("reviews.searchPh")} value={q} onChange={(e) => setQ(e.target.value)} />
    </div>
  );
}

export type MonitorRow = {
  id: string;
  name: string;
  ratingText: string;
  gbpText: string;
  gbpRatingText: string;
  good: number;
  bad: number;
  goal: number;
  remain: number;
  pct: number;
};

/** "Monitoring Target Review" table: 8 branches first, the rest behind "show other branches". */
export function MonitoringTable({ rows, linkBase, gbpNote }: { rows: MonitorRow[]; linkBase: string; gbpNote: string }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 8);
  const link = (id: string) => {
    const [path, qs] = linkBase.split("?");
    const p = new URLSearchParams(qs);
    p.set("b", id);
    return `${path}?${p.toString()}`;
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-2 py-2 font-bold">{t("common.branch")}</th>
              <th className="px-2 py-2 text-center font-bold">Rating</th>
              <th className="px-2 py-2 text-center font-bold" title={gbpNote}>
                {t("reviews.cGbp")}
              </th>
              <th className="px-2 py-2 text-center font-bold">{t("reviews.cGood")}</th>
              <th className="px-2 py-2 text-center font-bold">{t("reviews.cBad")}</th>
              <th className="px-2 py-2 text-center font-bold">{t("reviews.cTarget")}</th>
              <th className="px-2 py-2 text-center font-bold">{t("reviews.cRemain")}</th>
              <th className="w-48 px-2 py-2 font-bold" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-b border-[#EEF4F5]">
                <td className="px-2 py-2 font-bold">
                  <Link href={link(r.id)} className="hover:underline">
                    {r.name}
                  </Link>
                </td>
                <td className="px-2 py-2 text-center">{r.ratingText}</td>
                <td className="px-2 py-2 text-center">
                  <span className="font-semibold">{r.gbpText}</span>
                  {r.gbpRatingText ? <span className="text-xs text-muted"> · {r.gbpRatingText}★</span> : null}
                </td>
                <td className="px-2 py-2 text-center">{r.good}</td>
                <td className="px-2 py-2 text-center">{r.bad}</td>
                <td className="px-2 py-2 text-center">{r.goal}</td>
                <td className={cn("px-2 py-2 text-center font-extrabold", r.remain ? "bg-special-soft text-special" : "bg-ok-soft text-ok")}>{r.remain || "✓"}</td>
                <td className="px-2 py-2">
                  <ShareBar pct={r.pct} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">{gbpNote}</span>
        {rows.length > 8 ? (
          <button type="button" className={btnCls("ghost", "sm") + " ml-auto"} onClick={() => setAll(!all)}>
            {all ? t("reviews.showLess") : t("reviews.showMore", { n: rows.length - 8 })}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Reviews normally come from Google Business Profile. Until that connection is live, the CSV
 * import stays available here, out of the way, instead of on the page (no manual entry).
 */
export function InputMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [toRight, setToRight] = useState(false);
  const [dialog, setDialog] = useState<"" | "import">("");
  return (
    <div className="relative">
      <button
        type="button"
        className={btnCls("outline")}
        aria-expanded={open}
        onClick={(e) => {
          // Open toward the side that has room: the button can sit at either end of a filter row.
          setToRight(e.currentTarget.getBoundingClientRect().left + 256 <= window.innerWidth);
          setOpen(!open);
        }}
      >
        {t("reviews.inputMenu")} ▾
      </button>
      {open ? (
        <>
          <span className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className={cn("absolute top-[52px] z-40 flex w-60 flex-col gap-0.5 rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]", toRight ? "left-0" : "right-0")}>
            <button type="button" className="cursor-pointer rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold hover:bg-chip" onClick={() => (setDialog("import"), setOpen(false))}>
              {t("reviews.importTitle")}
            </button>
            <span className="px-3 py-1.5 text-[11px] leading-snug text-muted">{t("reviews.inputNote")}</span>
          </div>
        </>
      ) : null}
      {dialog === "import" ? (
        <Modal title={t("reviews.importTitle")} sub={t("reviews.importHint")} onClose={() => setDialog("")}>
          <div className="flex flex-col gap-3">
            <a href="/api/reviews/template" className={btnCls("ghost", "sm") + " self-start"}>
              {t("survey.template")}
            </a>
            <ReviewImport />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
