"use client";

import { useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Choice } from "@/components/choice";
import { CallOutHost, CallOutTrigger } from "@/components/call-out";
import { AttachmentList, FileAttach, type Attachment } from "@/components/file-attach";
import { Avatar, Button, Card, ErrorNote, Field, Modal, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { CLASSIFICATIONS, PAYMENT_METHODS, PRIORITIES, ROOT_CAUSE_CATEGORIES, SEVERITY_LABEL, SOLUTION_TYPES, SOURCES, type Priority, type Severity, type Source, SPECIALISTS } from "@/lib/domain";
import { numberTaxonomy, type TaxNode } from "@/lib/taxonomy";
import {
  addPostAction,
  completeCaseAction,
  handoverAction,
  removeMemberAction,
  setPostTagAction,
  toggleBoostAction,
  type CompleteInput,
  type Result,
} from "@/server/actions/complaints";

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
                <select className={inputCls} value={handover.userId} onChange={(e) => setHandover({ ...handover, userId: e.target.value })}>
                  <option value="">{t("common.pick")}</option>
                  {people
                    .filter((p) => p.id !== ownerId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.roleName}
                      </option>
                    ))}
                </select>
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

/** Read-only: progress is updated from the conversation box, by the Patrel team. */
export function ProgressBar({ stage, stages, handle, trail }: { stage: number; stages: StageInfo[]; handle: string; trail: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-extrabold">{t("case.progress")}</span>
        {handle ? <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-xs font-extrabold text-ok">{handle}</span> : null}
        {trail ? <span className="text-xs text-muted">{trail}</span> : null}
      </div>
      <ol className="m-0 grid list-none grid-cols-5 gap-1.5 p-0">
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
    </div>
  );
}

/* ---------------- conversation ---------------- */

export type ThreadPost = {
  id: string;
  system: boolean;
  author: string;
  mine: boolean;
  time: string;
  body: string;
  tag: "chronology" | "solution" | null;
  quote: { author: string; body: string } | null;
  boosts: string[];
  boostedByMe: boolean;
  files: Attachment[];
};

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function Thread({
  code,
  posts,
  members,
  canPost,
  canTag,
  progress,
}: {
  code: string;
  posts: ThreadPost[];
  members: string[];
  canPost: boolean;
  canTag: boolean;
  progress: ProgressControl | null;
}) {
  const { t } = useI18n();
  const { pending, run } = useAction();
  const [body, setBody] = useState("");
  const [tag, setTag] = useState<"" | "chronology" | "solution">("");
  const [replyTo, setReplyTo] = useState<ThreadPost | null>(null);
  const [stage, setStage] = useState("");
  const [contact, setContact] = useState(progress?.defaultContact ?? "");
  const [files, setFiles] = useState<Attachment[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const hasProgress = Boolean(progress && stage && contact);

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
    if (!body.trim() && !hasProgress && !files.length) return;
    run(
      () =>
        addPostAction({
          code,
          body,
          replyToId: replyTo?.id ?? null,
          tag: tag || null,
          progress: hasProgress ? { stage: Number(stage), contactedById: contact } : null,
          attachmentIds: files.map((x) => x.id),
        }),
      () => {
        setBody("");
        setFiles([]);
        setTag("");
        setReplyTo(null);
        setStage("");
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
                  <span className="text-xs text-muted">{p.time}</span>
                  {p.tag ? <Pill tone={p.tag === "chronology" ? "purple" : "ok"} className="!py-0.5 !text-[11px] max-sm:!text-xs">{p.tag === "chronology" ? t("case.tagChrono") : t("case.tagSol")}</Pill> : null}
                </div>
                {p.quote ? (
                  <div className="rounded-lg border-l-[3px] border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-soft">
                    <strong>{p.quote.author}</strong>: {p.quote.body}
                  </div>
                ) : null}
                {p.body ? <p className="m-0 text-sm leading-relaxed break-words whitespace-pre-wrap">{withMentions(p.body)}</p> : null}
                <AttachmentList files={p.files} />
                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-brand">
                  <button
                    type="button"
                    aria-pressed={p.boostedByMe}
                    title={p.boosts.join(", ")}
                    onClick={() => run(() => toggleBoostAction(p.id))}
                    className={cn("inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full px-2.5 sm:min-h-7", p.boostedByMe ? "bg-brand text-white" : "bg-chip text-soft")}
                  >
                    👍 +1{p.boosts.length ? <span className="font-extrabold">· {p.boosts.length}</span> : null}
                  </button>
                  {p.boosts.length ? <span className="text-[11px] max-sm:text-xs font-normal text-muted">{p.boosts.slice(0, 3).join(", ")}{p.boosts.length > 3 ? ` +${p.boosts.length - 3}` : ""}</span> : null}
                {canPost ? (
                  <>
                    <button
                      type="button"
                      className="inline-flex min-h-11 cursor-pointer items-center px-2 sm:min-h-0"
                      onClick={() => {
                        setReplyTo(p);
                        box.current?.focus();
                      }}
                    >
                      {t("case.reply")}
                    </button>
                    {canTag ? (
                      p.tag ? (
                        <button type="button" className="inline-flex min-h-11 cursor-pointer items-center px-2 text-muted sm:min-h-0" onClick={() => run(() => setPostTagAction(p.id, null))}>
                          {t("case.clearTag")}
                        </button>
                      ) : (
                        <>
                          <button type="button" className="cursor-pointer" onClick={() => run(() => setPostTagAction(p.id, "chronology"))}>
                            {t("case.asChrono")}
                          </button>
                          <button type="button" className="cursor-pointer" onClick={() => run(() => setPostTagAction(p.id, "solution"))}>
                            {t("case.asSolution")}
                          </button>
                        </>
                      )
                    ) : null}
                  </>
                ) : null}
                </div>
              </div>
            </div>
          ),
        )}
      </div>

      {canPost ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-line-strong p-3">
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
          <textarea
            ref={box}
            value={body}
            maxLength={5000}
            placeholder={t("case.write")}
            aria-label={t("case.write")}
            onChange={(e) => setBody(e.target.value)}
            className="min-h-20 w-full resize-y border-0 bg-transparent text-sm outline-none placeholder:text-muted"
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-muted">{t("case.mention")}</span>
            {members.map((name) => (
              <button
                key={name}
                type="button"
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#E9F5FC] px-2.5 py-1 text-xs font-semibold text-[#134A6E] sm:min-h-0"
                onClick={() => {
                  setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}@${name} `);
                  box.current?.focus();
                }}
              >
                @{name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs">
            <label htmlFor="pg" className="font-bold text-soft">
              {t("case.updateProgress")}
            </label>
            <select id="pg" value={stage} disabled={!progress || progress.stages.length === 0} onChange={(e) => setStage(e.target.value)} className={cn(inputCls, "!w-auto !rounded-full !px-2 text-xs max-sm:!h-11 max-sm:min-w-11 max-sm:text-base sm:!h-8")}>
              <option value="">{t("case.progNone")}</option>
              {progress?.stages.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <label htmlFor="cb" className="font-bold text-soft">
              {t("case.contactBy")}
            </label>
            <select id="cb" value={contact} disabled={!progress} onChange={(e) => setContact(e.target.value)} className={cn(inputCls, "!w-auto !rounded-full !px-2 text-xs max-sm:!h-11 max-sm:min-w-11 max-sm:text-base sm:!h-8")}>
              {progress?.contacts.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <span title={t("case.progLock")} className="text-[11px] max-sm:text-xs text-muted">
              🔒 {progress ? t("case.progOnly") : t("case.progLock")}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <FileAttach value={files} onChange={setFiles} className="mr-auto" />
            <select value={tag} aria-label={t("case.tagNone")} onChange={(e) => setTag(e.target.value as typeof tag)} className={cn(inputCls, "max-w-[230px] !rounded-full text-[13px] max-sm:text-base sm:!h-10")}>
              <option value="">{t("case.tagNone")}</option>
              <option value="chronology">{t("case.asChrono")}</option>
              <option value="solution">{t("case.asSolution")}</option>
            </select>
            <Button onClick={send} disabled={pending || (!body.trim() && !hasProgress && !files.length)}>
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
}: {
  code: string;
  doctors: string[];
  units: { id: string; name: string }[];
  nodes: TaxNode[];
  initial: { source: Source; severity: Severity; priority: Priority; treatmentDate: string; chronologyText: string; solutionText: string };
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [f, setF] = useState<CompleteInput>(() => ({
    source: initial.source,
    classification: SEVERITY_LABEL[initial.severity] as CompleteInput["classification"],
    priority: initial.priority,
    treatmentDate: initial.treatmentDate,
    paymentMethod: "card",
    patientType: "old",
    patientResponse: "pos",
    unitId: "",
    doctorName: "",
    specialist: "",
    transactionValue: null,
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
  }));
  const set = <K extends keyof CompleteInput>(k: K, v: CompleteInput[K]) => setF((cur) => ({ ...cur, [k]: v }));

  const numbered = useMemo(() => numberTaxonomy(nodes), [nodes]);
  const kids = (parentId: string | null | undefined) => (parentId === undefined || parentId === "" ? [] : numbered.filter((n) => n.parentId === parentId));
  const domains = kids(null);
  const categories = kids(f.domainId as string);
  const treatments = kids(f.categoryId as string);
  const subs = kids(f.treatmentId as string);
  const isDoctor = /dokter gigi/i.test(units.find((u) => u.id === f.unitId)?.name ?? "");

  const submit = () => {
    const missing =
      !f.treatmentDate || !f.unitId || !f.domainId || !f.categoryId || (treatments.length > 0 && !f.treatmentId) || (subs.length > 0 && !f.subTreatmentId) || !f.rootCauseCategory || (isDoctor && !f.doctorName.trim()) || !f.chronologyText.trim() || !f.solutionText.trim() || !f.solutionDate;
    if (missing) return setError(t("case.errComplete"));
    setError("");
    start(async () => {
      const res = await completeCaseAction(code, f);
      if (!res.ok) return setError(t(res.error));
      setOpen(false);
      router.refresh();
    });
  };

  const taxSelect = (key: "domainId" | "categoryId" | "treatmentId" | "subTreatmentId", label: string, options: typeof numbered, reset: Partial<CompleteInput>) => (
    <Field label={label} required={options.length > 0}>
      <select className={inputCls} value={(f[key] as string) ?? ""} disabled={options.length === 0} onChange={(e) => setF((cur) => ({ ...cur, ...reset, [key]: e.target.value }))}>
        <option value="">{t("common.pick")}</option>
        {options.map((n) => (
          <option key={n.id} value={n.id}>
            {n.number} {n.label}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <Button className="w-full" onClick={() => setOpen(true)}>
        {t("case.complete")}
      </Button>
      {open ? (
        <Modal wide title={t("case.formTitle")} sub={t("case.formSub")} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-4">
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={t("case.fSource")} required>
                <select className={inputCls} value={f.source} onChange={(e) => set("source", e.target.value as Source)}>
                  {SOURCES.map((s) => (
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
              <Field label={t("case.treatDate")} required>
                <input type="date" className={inputCls} value={f.treatmentDate} onChange={(e) => set("treatmentDate", e.target.value)} />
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

            <div className="flex flex-col gap-3 rounded-2xl bg-canvas p-4">
              <span className="text-[13px] font-extrabold">{t("case.taxTitle")}</span>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field label={t("case.unit")} required>
                  <select className={inputCls} value={f.unitId} onChange={(e) => set("unitId", e.target.value)}>
                    <option value="">{t("common.pick")}</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("case.fDoctor")} hint={isDoctor ? undefined : t("case.doctorOnly")} required={isDoctor}>
                  <input className={inputCls} list="doctor-names" placeholder={t("case.doctorPh")} disabled={!isDoctor} value={isDoctor ? f.doctorName : ""} onChange={(e) => set("doctorName", e.target.value)} />
                  <datalist id="doctor-names">
                    {doctors.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </Field>
                <Field label={t("case.fSpecialist")}>
                  <select className={inputCls} disabled={!isDoctor} value={isDoctor ? f.specialist : ""} onChange={(e) => set("specialist", e.target.value)}>
                    <option value="">{t("common.pick")}</option>
                    {SPECIALISTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("case.fTrxValue")} hint={t("case.fTrxHint")}>
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    step={1000}
                    value={f.transactionValue ?? ""}
                    onChange={(e) => set("transactionValue", e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  />
                </Field>
                {taxSelect("domainId", t("case.domain"), domains, { categoryId: "", treatmentId: "", subTreatmentId: "" })}
                {taxSelect("categoryId", t("case.fCat"), categories, { treatmentId: "", subTreatmentId: "" })}
                {taxSelect("treatmentId", t("case.treatment"), treatments, { subTreatmentId: "" })}
                {taxSelect("subTreatmentId", t("case.subTreatment"), subs, {})}
              </div>
              <span className="text-xs text-muted">{t("case.taxHint")}</span>
            </div>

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

            <Field label={t("case.fChrono")} hint={t("case.fromThread")} required>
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
              <Field label={t("case.fSolDate")} required>
                <input type="date" className={inputCls} value={f.solutionDate} onChange={(e) => set("solutionDate", e.target.value)} />
              </Field>
            </div>
            <Field label={t("case.fSolution")} hint={t("case.fromThread")} required>
              <textarea className={cn(inputCls, "!h-28 py-2")} value={f.solutionText} onChange={(e) => set("solutionText", e.target.value)} />
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-soft">{t("case.rootCat")} *</span>
              <Choice label={t("case.rootCat")} value={f.rootCauseCategory} onChange={(v) => set("rootCauseCategory", v)} options={ROOT_CAUSE_CATEGORIES.map((v) => ({ value: v, label: t(`enums.rootCause.${v}`) }))} />
            </div>
            <Field label={t("case.rootCause")} hint={t("case.rootCauseHint")}>
              <textarea className={cn(inputCls, "!h-20 py-2")} value={f.rootCause} onChange={(e) => set("rootCause", e.target.value)} />
            </Field>

            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={submit} disabled={pending}>
                {t("case.submit")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
