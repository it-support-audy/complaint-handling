"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Choice } from "@/components/choice";
import { CallOutHost, CallOutTrigger } from "@/components/call-out";
import { AttachmentList, FileAttach, type Attachment } from "@/components/file-attach";
import { RichEditor, type RichEditorHandle } from "@/components/rich-editor";
import { RichText } from "@/components/rich-text";
import { docIsEmpty, textToDoc, type RichNode } from "@/lib/rich";
import { ChronologyEditor } from "@/components/chronology-editor";
import { Avatar, Button, Card, ErrorNote, Field, FieldError, Modal, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { CLASSIFICATIONS, FORM_SOURCES, PAYMENT_METHODS, PRIORITIES, ROOT_CAUSE_CATEGORIES, SEVERITY_LABEL, SOLUTION_TYPES, type Priority, type Severity, type Source } from "@/lib/domain";
import { type TaxNode } from "@/lib/taxonomy";
import { SearchSelect } from "@/components/search-select";
import { TaxonomyFields, focusFirstInvalid, missingTaxonomy, type TaxonomyValue } from "@/components/taxonomy-fields";
import { draftRootCauseAction } from "@/server/actions/ai";
import {
  addPostAction,
  completeCaseAction,
  editCompletionAction,
  editChronologyAction,
  editPostAction,
  handoverAction,
  removeMemberAction,
  setPostTagAction,
  toggleBoostAction,
  type CompleteInput,
  type Result,
} from "@/server/actions/complaints";
import { markCaseReadAction } from "@/server/actions/app";
import { verifyCaseAction } from "@/server/actions/reports";

/** Opening a case reads its notifications: no separate "mark as read" needed. Rendered only while some are unread. */
export function MarkCaseRead({ complaintId }: { complaintId: string }) {
  useEffect(() => {
    // Not worth an error message: they simply stay unread until the next visit.
    markCaseReadAction(complaintId).catch(() => {});
  }, [complaintId]);
  return null;
}

/** Approves a closing report; the case then moves to Riwayat komplain. */
export function VerifyButton({ complaintId }: { complaintId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <>
      <Button
        size="sm"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const res = await verifyCaseAction(complaintId);
            setError(res.ok ? "" : t(res.error));
            router.refresh();
          })
        }
      >
        {t("perf.verify")}
      </Button>
      <ErrorNote>{error}</ErrorNote>
    </>
  );
}

type Person = { id: string; name: string; roleName: string };
type Member = { id: string; name: string; auto: boolean; pending: boolean; note: string | null };
/** What the composer needs to update the progress; null when the user may not. */
export type ProgressControl = { stages: { value: number; label: string }[]; contacts: { id: string; label: string }[]; defaultContact: string };

/** Runs a server action, shows its error if any, and refreshes the page data. */
function useAction() {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) window.alert(t(res.error));
      else after?.();
      router.refresh();
    });
  return { pending, run };
}

/* ---------------- chronology ---------------- */

export function ChronologyCard({ code, doc, text, canEdit, edits, children }: { code: string; doc: RichNode | null; text: string; canEdit: boolean; edits: { name: string; time: string }[]; children: ReactNode }) {
  const { t } = useI18n();
  const { pending, run } = useAction();
  const [draft, setDraft] = useState<RichNode | null>(null);
  const [editing, setEditing] = useState(false);
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-base font-extrabold">{t("case.chronology")}</h2>
        {canEdit && !editing ? (
          <Button variant="outline" size="sm" onClick={() => (setDraft(null), setEditing(true))}>
            {t("common.edit")}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <>
          <ChronologyEditor initial={doc ?? textToDoc(text)} onChange={setDraft} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={pending || !draft || docIsEmpty(draft)} onClick={() => run(() => editChronologyAction(code, draft), () => setEditing(false))}>
              {t("common.save")}
            </Button>
          </div>
        </>
      ) : doc ? (
        <RichText doc={doc} />
      ) : (
        <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap">{text}</p>
      )}
      {children}
      {edits.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 border-t border-line p-0 pt-2 text-xs text-muted">
          {edits.map((e, i) => (
            <li key={i}>{t("case.editedBy", e)}</li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

/* ---------------- members ---------------- */

export function MembersBar({ code, members, ownerId, people, canEdit, meId }: { code: string; members: Member[]; ownerId: string | null; people: Person[]; canEdit: boolean; meId: string }) {
  const { t } = useI18n();
  const { pending, run } = useAction();
  const [handover, setHandover] = useState<{ userId: string; note: string } | null>(null);

  return (
    <CallOutHost people={people} meId={meId}>
      <div className={cn("flex flex-wrap items-center gap-2", pending && "opacity-70")}>
        <span className="text-[13px] font-bold text-soft">{t("case.inCase")}</span>
        {members.map((m) => (
          <span
            key={m.id}
            title={m.pending ? (m.note ?? undefined) : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full py-1 pl-1 text-[13px] font-semibold",
              m.pending ? "border border-dashed border-line-strong bg-white text-soft" : m.id === ownerId ? "bg-brand-soft text-brand-dark" : "bg-chip",
              canEdit && m.id !== ownerId ? "pr-1.5" : "pr-3",
            )}
          >
            <Avatar name={m.name} size={24} />
            {m.name}
            {m.id === ownerId ? <span className="text-[11px] max-sm:text-xs font-extrabold">· {t("case.owner")}</span> : null}
            {m.pending ? <span className="text-[11px] max-sm:text-xs font-bold text-muted">· {t("case.pendingTag")}</span> : null}
            {canEdit && m.id !== ownerId ? (
              <button type="button" aria-label={`${t("case.remove")} ${m.name}`} title={t("case.remove")} onClick={() => run(() => removeMemberAction(code, m.id))} className="h-6 w-6 cursor-pointer rounded-full text-muted hover:bg-white">
                ×
              </button>
            ) : null}
          </span>
        ))}
        {canEdit ? (
          <>
            <CallOutTrigger code={code} memberIds={members.map((m) => m.id)} />
            <Button variant="outline" size="sm" onClick={() => setHandover({ userId: "", note: "" })}>
              {t("case.handover")}
            </Button>
          </>
        ) : null}

        {handover ? (
          <Modal title={t("case.handover")} onClose={() => setHandover(null)}>
            <div className="flex flex-col gap-3.5">
              <Field label={t("case.handoverTo")} required>
                <SearchSelect
                  label={t("case.handoverTo")}
                  value={handover.userId}
                  onChange={(v) => setHandover({ ...handover, userId: v })}
                  placeholder={t("case.handoverPh")}
                  options={people.filter((p) => p.id !== ownerId).map((p) => ({ value: p.id, label: `${p.name} · ${p.roleName}` }))}
                />
              </Field>
              <Field label={t("case.handoverNote")}>
                <textarea className={cn(inputCls, "!h-24 py-2")} value={handover.note} maxLength={1000} onChange={(e) => setHandover({ ...handover, note: e.target.value })} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setHandover(null)}>
                  {t("common.cancel")}
                </Button>
                <Button disabled={!handover.userId || pending} onClick={() => run(() => handoverAction(code, handover.userId, handover.note), () => setHandover(null))}>
                  {t("case.handover")}
                </Button>
              </div>
            </div>
          </Modal>
        ) : null}
      </div>
    </CallOutHost>
  );
}

/* ---------------- progress ---------------- */

export type StageInfo = { label: string; meta: string; by: string };

/** Progress steps, plus (for the Patrel team) a separate "Update progress" form. */
export function ProgressBar({ code, stage, stages, handle, trail, progress }: { code: string; stage: number; stages: StageInfo[]; handle: string; trail: string; progress: ProgressControl | null }) {
  const { t } = useI18n();
  const { pending, run } = useAction();
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState("");
  const [contact, setContact] = useState(progress?.defaultContact ?? "");
  const [note, setNote] = useState("");
  const canUpdate = Boolean(progress && progress.stages.length);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-extrabold">{t("case.progress")}</span>
        {handle ? <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-xs font-extrabold text-ok">{handle}</span> : null}
        {trail ? <span className="text-xs text-muted">{trail}</span> : null}
        {canUpdate ? (
          <Button size="sm" className="ml-auto" onClick={() => setOpen(true)}>
            ↻ {t("case.updateProgress")}
          </Button>
        ) : null}
      </div>
      <ol className="m-0 grid list-none gap-1.5 p-0" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => {
          const done = i < stage;
          const current = i === stage;
          return (
            <li key={s.label} aria-current={current ? "step" : undefined} className="flex min-w-0 flex-col gap-1">
              <span className={cn("block h-2 rounded-full", done ? "bg-brand" : current ? "bg-[#E5A50A]" : "bg-[#E4ECEE]")} />
              <span className={cn("truncate text-xs max-sm:text-[12px]", current ? "font-extrabold text-ink" : done ? "font-bold text-soft" : "font-medium text-muted")}>{s.label}</span>
              {s.meta ? <span className="truncate text-[11px] max-sm:text-xs text-muted max-sm:hidden">{s.meta}</span> : null}
              {s.by ? <span className="truncate text-[11px] max-sm:text-xs font-semibold text-soft max-sm:hidden">{s.by}</span> : null}
            </li>
          );
        })}
      </ol>
      {open && progress ? (
        <Modal title={t("case.updateProgress")} sub={t("case.progSub")} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-soft">{t("case.progTo")} *</span>
              <Choice label={t("case.progTo")} value={next} onChange={setNext} options={progress.stages.map((o) => ({ value: String(o.value), label: o.label }))} />
            </div>
            <Field label={t("case.contactBy")} required>
              <select className={inputCls} value={contact} onChange={(e) => setContact(e.target.value)}>
                {progress.contacts.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("case.progNote")}>
              <textarea className={cn(inputCls, "!h-20 py-2")} value={note} maxLength={2000} placeholder={t("case.progNotePh")} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={pending || !next || !contact}
                onClick={() =>
                  run(
                    () => addPostAction({ code, body: note.trim(), progress: { stage: Number(next), contactedById: contact }, attachmentIds: [] }),
                    () => {
                      setOpen(false);
                      setNext("");
                      setNote("");
                    },
                  )
                }
              >
                {t("case.progSave")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/* ---------------- conversation ---------------- */

export type Reaction = { emoji: string; names: string[]; mine: boolean };
export type ThreadPost = {
  id: string;
  system: boolean;
  author: string;
  mine: boolean;
  time: string;
  /** When the author last edited it, formatted. */
  edited: string | null;
  body: string;
  doc: RichNode | null;
  tag: "chronology" | "solution" | null;
  quote: { author: string; body: string } | null;
  reactions: Reaction[];
  files: Attachment[];
};

const REACTIONS = ["👍", "❤️", "🙏", "👏", "😊", "😮", "✅", "⚠️"];

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Emoji picker and the "⋯" menu of one post. */
function PostActions({ post, canPost, canTag, onReply, onEdit, run }: { post: ThreadPost; canPost: boolean; canTag: boolean; onReply: () => void; onEdit?: () => void; run: (fn: () => Promise<Result>) => void }) {
  const { t } = useI18n();
  const [menu, setMenu] = useState<"" | "emoji" | "more">("");
  const close = () => setMenu("");
  const react = (emoji: string) => {
    close();
    run(() => toggleBoostAction(post.id, emoji));
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
      {post.reactions.map((r) => (
        <button
          key={r.emoji}
          type="button"
          aria-pressed={r.mine}
          title={r.names.join(", ")}
          onClick={() => react(r.emoji)}
          className={cn("inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-2", r.mine ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-white text-soft hover:bg-chip")}
        >
          <span>{r.emoji}</span>
          <span className="font-extrabold">{r.names.length}</span>
        </button>
      ))}
      <span className="relative">
        <button type="button" title={t("case.react")} aria-label={t("case.react")} onClick={() => setMenu(menu === "emoji" ? "" : "emoji")} className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full bg-chip px-2.5 text-soft hover:bg-line">
          ☺︎<span className="text-[11px]">+</span>
        </button>
        {menu === "emoji" ? (
          <>
            <span className="fixed inset-0 z-30" onClick={close} />
            <span className="absolute bottom-10 left-0 z-40 flex gap-0.5 rounded-full bg-white p-1 shadow-[0_10px_30px_rgba(16,60,70,0.2)]">
              {REACTIONS.map((e) => (
                <button key={e} type="button" aria-label={e} onClick={() => react(e)} className="h-9 w-9 cursor-pointer rounded-full text-lg hover:bg-chip">
                  {e}
                </button>
              ))}
            </span>
          </>
        ) : null}
      </span>
      {canPost ? (
        <button type="button" className="inline-flex min-h-8 cursor-pointer items-center px-2 text-brand" onClick={onReply}>
          {t("case.reply")}
        </button>
      ) : null}
      {onEdit ? (
        <button type="button" className="inline-flex min-h-8 cursor-pointer items-center px-2 text-brand" onClick={onEdit}>
          {t("common.edit")}
        </button>
      ) : null}
      {canPost && canTag ? (
        <span className="relative">
          <button type="button" title={t("case.moreActions")} aria-label={t("case.moreActions")} onClick={() => setMenu(menu === "more" ? "" : "more")} className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-base font-extrabold text-muted hover:bg-chip">
            ⋯
          </button>
          {menu === "more" ? (
            <>
              <span className="fixed inset-0 z-30" onClick={close} />
              <span className="absolute bottom-10 left-0 z-40 flex min-w-[230px] flex-col gap-0.5 rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.2)]">
                {post.tag !== "chronology" ? (
                  <button type="button" className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-chip" onClick={() => (close(), run(() => setPostTagAction(post.id, "chronology")))}>
                    {t("case.asChrono")}
                  </button>
                ) : null}
                {post.tag !== "solution" ? (
                  <button type="button" className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-chip" onClick={() => (close(), run(() => setPostTagAction(post.id, "solution")))}>
                    {t("case.asSolution")}
                  </button>
                ) : null}
                {post.tag ? (
                  <button type="button" className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] text-muted hover:bg-chip" onClick={() => (close(), run(() => setPostTagAction(post.id, null)))}>
                    {t("case.clearTag")}
                  </button>
                ) : null}
              </span>
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

export function Thread({ code, posts, members, canPost, canTag }: { code: string; posts: ThreadPost[]; members: string[]; canPost: boolean; canTag: boolean }) {
  const { t } = useI18n();
  const { pending, run } = useAction();
  const [doc, setDoc] = useState<RichNode | null>(null);
  const [tag, setTag] = useState<"" | "chronology" | "solution">("");
  const [replyTo, setReplyTo] = useState<ThreadPost | null>(null);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [editorKey, setEditorKey] = useState(0);
  const [editing, setEditing] = useState<{ id: string; doc: RichNode | null } | null>(null);
  const box = useRef<RichEditorHandle>(null);
  const empty = docIsEmpty(doc) && !files.length;

  const mentionRe = useMemo(() => (members.length ? new RegExp(`(@(?:${members.map(escapeRegExp).join("|")}))`, "g") : null), [members]);
  const withMentions = (text: string): ReactNode =>
    mentionRe
      ? text.split(mentionRe).map((part, i) =>
          i % 2 ? (
            <span key={i} className="rounded-md bg-[#E9F5FC] px-1 font-semibold text-[#134A6E]">
              {part}
            </span>
          ) : (
            part
          ),
        )
      : text;

  const send = () => {
    if (empty) return;
    run(
      () => addPostAction({ code, body: "", doc, replyToId: replyTo?.id ?? null, tag: tag || null, attachmentIds: files.map((x) => x.id) }),
      () => {
        setDoc(null);
        setFiles([]);
        setTag("");
        setReplyTo(null);
        setEditorKey((k) => k + 1);
      },
    );
  };

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="m-0 text-base font-extrabold">
        {t("case.conv")} <span className="text-sm font-semibold text-muted">· {posts.filter((p) => !p.system).length} {t("case.posts")}</span>
      </h2>
      {posts.length === 0 ? <p className="m-0 text-sm text-muted">{t("case.noPosts")}</p> : null}
      <div className="flex flex-col gap-3.5">
        {posts.map((p) =>
          p.system ? (
            <div key={p.id} className="flex items-center gap-2 text-xs text-muted">
              <span className="h-px flex-1 bg-line" />
              <span className="text-center">
                {p.body} · {p.author} · {p.time}
              </span>
              <span className="h-px flex-1 bg-line" />
            </div>
          ) : (
            <div key={p.id} className="flex gap-3">
              <Avatar name={p.author} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold">{p.author}</span>
                  <span className="text-xs text-muted">
                    {p.time}
                    {p.edited ? ` · ${t("case.edited", { time: p.edited })}` : null}
                  </span>
                  {p.tag ? <Pill tone={p.tag === "chronology" ? "purple" : "ok"} className="!py-0.5 !text-[11px] max-sm:!text-xs">{p.tag === "chronology" ? t("case.tagChrono") : t("case.tagSol")}</Pill> : null}
                </div>
                {p.quote ? (
                  <div className="rounded-lg border-l-[3px] border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-soft">
                    <strong>{p.quote.author}</strong>: {p.quote.body}
                  </div>
                ) : null}
                {editing?.id === p.id ? (
                  <div className="flex flex-col gap-2">
                    <RichEditor label={t("common.edit")} minHeight={90} initial={p.doc ?? textToDoc(p.body)} onChange={(doc) => setEditing({ id: p.id, doc })} />
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setEditing(null)}>
                        {t("common.cancel")}
                      </Button>
                      <Button size="sm" disabled={pending || !editing.doc || docIsEmpty(editing.doc)} onClick={() => run(() => editPostAction(p.id, editing.doc), () => setEditing(null))}>
                        {t("common.save")}
                      </Button>
                    </div>
                  </div>
                ) : p.doc ? (
                  <RichText doc={p.doc} highlight={withMentions} className="rich text-sm leading-relaxed break-words" />
                ) : p.body ? (
                  <p className="m-0 text-sm leading-relaxed break-words whitespace-pre-wrap">{withMentions(p.body)}</p>
                ) : null}
                <AttachmentList files={p.files} />
                <PostActions
                  post={p}
                  canPost={canPost}
                  canTag={canTag}
                  run={run}
                  onEdit={p.mine && canPost && !editing ? () => setEditing({ id: p.id, doc: null }) : undefined}
                  onReply={() => {
                    setReplyTo(p);
                    box.current?.focus();
                  }}
                />
              </div>
            </div>
          ),
        )}
      </div>

      {canPost ? (
        <div className="flex flex-col gap-2">
          {replyTo ? (
            <div className="flex items-start gap-2 rounded-lg bg-canvas px-2.5 py-1.5 text-xs text-soft">
              <span className="min-w-0 flex-1 truncate">
                {t("case.replyingTo")} <strong>{replyTo.author}</strong>: {replyTo.body}
              </span>
              <button type="button" aria-label={t("common.cancel")} className="cursor-pointer font-bold" onClick={() => setReplyTo(null)}>
                ×
              </button>
            </div>
          ) : null}
          <RichEditor key={editorKey} ref={box} label={t("case.write")} placeholder={t("case.write")} minHeight={90} onChange={setDoc} />
          {members.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-muted">{t("case.mention")}</span>
              {members.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#E9F5FC] px-2.5 py-1 text-xs font-semibold text-[#134A6E] sm:min-h-0"
                  onClick={() => box.current?.insertText(`@${name} `)}
                >
                  @{name}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <FileAttach value={files} onChange={setFiles} className="mr-auto" />
            {canTag ? (
              <select value={tag} aria-label={t("case.tagNone")} onChange={(e) => setTag(e.target.value as typeof tag)} className={cn(inputCls, "max-w-[230px] !rounded-full text-[13px] max-sm:text-base sm:!h-10")}>
                <option value="">{t("case.tagNone")}</option>
                <option value="chronology">{t("case.asChrono")}</option>
                <option value="solution">{t("case.asSolution")}</option>
              </select>
            ) : null}
            <Button onClick={send} disabled={pending || empty}>
              {t("case.post")}
            </Button>
          </div>
        </div>
      ) : (
        <p className="m-0 text-[13px] text-muted">{t("case.closedNoPost")}</p>
      )}
    </Card>
  );
}

/* ---------------- complete & close ---------------- */

const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export function CompleteCase({
  code,
  units,
  nodes,
  initial,
  doctors,
  aiOn,
  edit,
}: {
  code: string;
  doctors: string[];
  aiOn: boolean;
  units: { id: string; name: string }[];
  nodes: TaxNode[];
  initial: { source: Source; severity: Severity; priority: Priority; treatmentDate: string; chronologyText: string; solutionText: string; compTotal: number };
  /** Edit the report of a closed case instead of closing it; people adds "who responded to the patient". */
  edit?: { value: CompleteInput; people?: { id: string; name: string; hint?: string }[]; contactedById?: string; openNow?: boolean };
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(edit?.openNow ?? false);
  const [contactedById, setContactedById] = useState(edit?.contactedById ?? "");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [f, setF] = useState<CompleteInput>(() => edit?.value ?? {
    source: initial.source,
    classification: SEVERITY_LABEL[initial.severity] as CompleteInput["classification"],
    priority: initial.priority,
    treatmentDate: initial.treatmentDate,
    paymentMethod: "non_insurance",
    patientType: "old",
    patientResponse: "pos",
    unitId: "",
    doctorName: "",
    specialist: "",
    transactionValue: initial.compTotal > 0 ? initial.compTotal : null,
    domainId: "",
    categoryId: "",
    treatmentId: "",
    subTreatmentId: "",
    hasIc: false,
    hasIo: false,
    chronologyText: initial.chronologyText,
    solutionType: "apology",
    solutionDate: todayWib(),
    solutionText: initial.solutionText,
    rootCauseCategory: "" as CompleteInput["rootCauseCategory"],
    rootCause: "",
  });
  const set = <K extends keyof CompleteInput>(k: K, v: CompleteInput[K]) => setF((cur) => ({ ...cur, [k]: v }));

  const [rootEditing, setRootEditing] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  // Red marks appear after the first submit attempt and disappear as the fields are filled.
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const tax = f as TaxonomyValue;
  // Retired nodes stay visible only where this report already uses them.
  const used = [edit?.value.domainId, edit?.value.categoryId, edit?.value.treatmentId, edit?.value.subTreatmentId];
  const usable = nodes.filter((n) => n.active || used.includes(n.id));
  const labelOf = (id: unknown) => nodes.find((n) => n.id === id)?.label ?? "";
  const draftRoot = () => {
    setAiError("");
    setAiBusy(true);
    start(async () => {
      const taxonomy = [units.find((u) => u.id === f.unitId)?.name, labelOf(f.domainId), labelOf(f.categoryId), labelOf(f.treatmentId), labelOf(f.subTreatmentId)].filter(Boolean).join(" › ");
      const res = await draftRootCauseAction(code, {
        chronologyText: f.chronologyText,
        solutionText: f.solutionText,
        rootCauseCategory: f.rootCauseCategory ? t(`enums.rootCause.${f.rootCauseCategory}`) : "",
        taxonomy,
      });
      setAiBusy(false);
      if (!res.ok) return setAiError(t(res.error));
      set("rootCause", res.text);
      setRootEditing(false);
    });
  };
  const missing = new Set<string>(missingTaxonomy(tax, units, usable));
  if (!f.treatmentDate) missing.add("treatmentDate");
  if (!f.chronologyText.trim()) missing.add("chronologyText");
  if (!f.solutionDate) missing.add("solutionDate");
  if (!f.solutionText.trim()) missing.add("solutionText");
  if (!f.rootCauseCategory) missing.add("rootCauseCategory");
  const marked = tried ? missing : new Set<string>();
  const err = (k: string) => (marked.has(k) ? t("common.fieldRequired") : undefined);

  const submit = () => {
    setTried(true);
    if (missing.size) {
      setError("");
      return focusFirstInvalid(form.current);
    }
    setError("");
    start(async () => {
      const res = edit ? await editCompletionAction(code, { ...f, contactedById }) : await completeCaseAction(code, f);
      if (!res.ok) return setError(t(res.error));
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      {edit ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          {t("perf.change")}
        </Button>
      ) : (
        <Button className="w-full" onClick={() => setOpen(true)}>
          {t("case.complete")}
        </Button>
      )}
      {open ? (
        // In a right-aligned, no-wrap table cell the dialog must not inherit that.
        <div className="text-left whitespace-normal">
        <Modal wide title={edit ? t("case.editReportTitle") : t("case.formTitle")} sub={edit ? t("case.editReportSub") : t("case.formSub")} onClose={() => setOpen(false)}>
          <div ref={form} className="flex flex-col gap-4">
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={t("case.fSource")} required>
                <select className={inputCls} value={f.source} onChange={(e) => set("source", e.target.value as Source)}>
                  {(FORM_SOURCES.includes(initial.source as (typeof FORM_SOURCES)[number]) ? FORM_SOURCES : [...FORM_SOURCES, initial.source]).map((s) => (
                    <option key={s} value={s}>
                      {t(`enums.source.${s}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("case.fClass")} required>
                <select className={inputCls} value={f.classification} onChange={(e) => set("classification", e.target.value as CompleteInput["classification"])}>
                  {CLASSIFICATIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("case.fPriority")} required>
                <select className={inputCls} value={f.priority} onChange={(e) => set("priority", e.target.value as Priority)}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {t(`enums.priority.${p}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("case.treatDate")} required error={err("treatmentDate")}>
                <input type="date" className={inputCls} min="2000-01-01" max={todayWib()} value={f.treatmentDate} onChange={(e) => set("treatmentDate", e.target.value)} />
              </Field>
              <Field label={t("case.fPay")} required>
                <select className={inputCls} value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value as CompleteInput["paymentMethod"])}>
                  {PAYMENT_METHODS.map((p) => (
                    <option key={p} value={p}>
                      {t(`enums.payment.${p}`)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-soft">{t("case.fPatient")} *</span>
                <Choice label={t("case.fPatient")} value={f.patientType} onChange={(v) => set("patientType", v)} options={(["old", "new"] as const).map((v) => ({ value: v, label: t(`enums.patientType.${v}`) }))} />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-soft">{t("case.fResp")} *</span>
                <Choice label={t("case.fResp")} value={f.patientResponse} onChange={(v) => set("patientResponse", v)} options={(["pos", "neg"] as const).map((v) => ({ value: v, label: t(`enums.response.${v}`) }))} />
              </div>
            </div>

            <TaxonomyFields value={tax} onChange={(patch) => setF((cur) => ({ ...cur, ...patch }))} units={units} nodes={usable} doctors={doctors} compTotal={initial.compTotal} missing={marked} />

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-soft">{t("case.fFiles")}</span>
              <div className="flex flex-wrap gap-4">
                {(
                  [
                    ["hasIc", t("case.ic")],
                    ["hasIo", t("case.io")],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={f[key]} onChange={(e) => set(key, e.target.checked)} className="h-4 w-4 accent-[#0B7F70]" />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <Field label={t("case.fChrono")} hint={t("case.fromThread")} required error={err("chronologyText")}>
              <textarea className={cn(inputCls, "!h-32 py-2")} value={f.chronologyText} onChange={(e) => set("chronologyText", e.target.value)} />
            </Field>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label={t("case.fSolType")} required>
                <select className={inputCls} value={f.solutionType} onChange={(e) => set("solutionType", e.target.value as CompleteInput["solutionType"])}>
                  {SOLUTION_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {t(`enums.solutionType.${s}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("case.fSolDate")} required error={err("solutionDate")}>
                <input type="date" className={inputCls} min="2000-01-01" max={todayWib()} value={f.solutionDate} onChange={(e) => set("solutionDate", e.target.value)} />
              </Field>
            </div>
            <Field label={t("case.fSolution")} hint={t("case.fromThread")} required error={err("solutionText")}>
              <textarea className={cn(inputCls, "!h-28 py-2")} value={f.solutionText} onChange={(e) => set("solutionText", e.target.value)} />
            </Field>
            <div className={cn("flex flex-col gap-1.5", err("rootCauseCategory") && "field-invalid")}>
              <span className="text-xs font-bold text-soft">{t("case.rootCat")} *</span>
              <Choice label={t("case.rootCat")} value={f.rootCauseCategory} onChange={(v) => set("rootCauseCategory", v)} options={ROOT_CAUSE_CATEGORIES.map((v) => ({ value: v, label: t(`enums.rootCause.${v}`) }))} />
              {err("rootCauseCategory") ? <FieldError>{err("rootCauseCategory")}</FieldError> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-soft">{t("case.rootCause")}</span>
                <span className="ml-auto flex gap-2">
                  {aiOn ? (
                    <Button size="sm" variant="outline" disabled={aiBusy || pending} onClick={draftRoot}>
                      {aiBusy ? t("case.rootAiBusy") : f.rootCause ? t("case.rootAiAgain") : t("case.rootAi")}
                    </Button>
                  ) : null}
                  {!rootEditing ? (
                    <Button size="sm" variant="outline" onClick={() => setRootEditing(true)}>
                      {f.rootCause ? t("case.rootEdit") : t("case.rootManual")}
                    </Button>
                  ) : null}
                </span>
              </div>
              {rootEditing ? (
                <textarea autoFocus className={cn(inputCls, "!h-28 py-2")} value={f.rootCause} onChange={(e) => set("rootCause", e.target.value)} />
              ) : (
                <div className="min-h-16 rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm whitespace-pre-wrap text-soft">{f.rootCause || <span className="text-muted">{aiOn ? t("case.rootEmpty") : t("case.rootAiOff")}</span>}</div>
              )}
              {aiError ? <ErrorNote>{aiError}</ErrorNote> : <span className="text-xs text-muted">{t("case.rootCauseHint")}</span>}
            </div>
            {edit?.people ? (
              <Field label={t("perf.responder")}>
                <SearchSelect label={t("perf.responder")} value={contactedById} onChange={setContactedById} options={edit.people.map((p) => ({ value: p.id, label: p.name, hint: p.hint }))} />
              </Field>
            ) : null}

            <ErrorNote>{marked.size ? t("common.fillMarked", { n: marked.size }) : error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={submit} disabled={pending}>
                {edit ? t("common.save") : t("case.submit")}
              </Button>
            </div>
          </div>
        </Modal>
        </div>
      ) : null}
    </>
  );
}
