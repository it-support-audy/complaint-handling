import Link from "next/link";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { JoinCaseButton } from "@/components/call-out";
import { AttachmentList } from "@/components/file-attach";
import { Card, PRIORITY_TONE, Pill, SLA_TONE, HeaderToolsRow } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, fmtDuration, list } from "@/i18n/shared";
import { SLA_DAYS, STAGE_CLOSED, awayReason, rupiah, slaState } from "@/lib/domain";
import { COMP_APPROVER_ROLE, COMP_HANDLER_ROLE, SCORE_EDITOR_ROLE, can, mayApprove, type ModuleKey } from "@/lib/rbac";
import { attachmentColumns } from "@/server/attachments";
import { docImageIds, type RichNode } from "@/lib/rich";
import { completionInput, doctorNames, activeUsers, branchesForUser } from "@/server/queries";
import { getEmergency, onLeaveIds } from "@/server/away";
import { requirePermission, withVisibility } from "@/server/session";
import { ChronologyCard, CompleteCase, MarkCaseRead, MembersBar, ProgressBar, Thread, VerifyButton, type ProgressControl, type StageInfo, type ThreadPost } from "./case-client";
import { CompensationCard, type CompItem } from "./compensation";
import { EditCaseInfo, EditScore, type CaseInfo } from "./case-info";
import { AiSummaryCard, type AiSummaryData } from "./ai-summary";
import { aiEnabled } from "@/server/ai-summary";

const { complaints, complaintPosts, stageLog, taxonomyUnits, taxonomyNodes, attachments, postBoosts, users, compensations, caseSummaries, auditLog, notifications } = schema;

/** What was filled in when the case was completed: taxonomy, chronology and solution, at a glance. */
async function CompletionSummary({ k }: { k: typeof schema.completions.$inferSelect }) {
  const { t, locale } = await getI18n();
  const ids = [k.domainId, k.categoryId, k.treatmentId, k.subTreatmentId].filter((x): x is string => Boolean(x));
  const [unit, nodes, completedBy] = await Promise.all([
    k.unitId ? db.select({ name: taxonomyUnits.name }).from(taxonomyUnits).where(eq(taxonomyUnits.id, k.unitId)).then((r) => r[0]?.name ?? "") : Promise.resolve(""),
    ids.length ? db.select({ id: taxonomyNodes.id, label: taxonomyNodes.label }).from(taxonomyNodes).where(inArray(taxonomyNodes.id, ids)) : Promise.resolve([]),
    db.select({ name: users.name }).from(users).where(eq(users.id, k.completedById)).then((r) => r[0]?.name ?? ""),
  ]);
  const path = [unit, ...ids.map((id) => nodes.find((n) => n.id === id)?.label ?? "")].filter(Boolean).join(" › ");
  const row = (label: string, value: React.ReactNode) =>
    value ? (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-bold tracking-wide text-muted uppercase">{label}</span>
        <span className="text-[13px] whitespace-pre-wrap text-ink">{value}</span>
      </div>
    ) : null;
  return (
    <Card className="flex flex-col gap-3 !p-4">
      <div className="flex flex-col">
        <h2 className="m-0 text-base font-extrabold">{t("case.sumTitle")}</h2>
        <span className="text-xs text-muted">{t("case.sumSub", { name: completedBy, date: fmtDate(k.completedAt, locale, true) })}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone={k.verifiedAt ? "ok" : "warn"} className="!py-0.5 !text-[11px]">
          {k.verifiedAt ? t("case.sumVerified") : t("case.sumUnverified")}
        </Pill>
        <Pill className="!py-0.5 !text-[11px]">{k.classification}</Pill>
        <Pill className="!py-0.5 !text-[11px]">{t(`enums.response.${k.patientResponse}`)}</Pill>
        {k.hasInformedConsent ? <Pill className="!py-0.5 !text-[11px]">IC ✓</Pill> : null}
        {k.hasInformedOption ? <Pill className="!py-0.5 !text-[11px]">IO ✓</Pill> : null}
      </div>
      {row(t("case.sumTax"), path)}
      {row(t("case.fDoctor"), k.doctorName ? `${k.doctorName}${k.specialist ? ` · ${k.specialist}` : ""}` : "")}
      {row(t("case.fTrxValue"), k.transactionValue ? rupiah(k.transactionValue) : "")}
      <details className="group rounded-xl bg-canvas px-3 py-2" open>
        <summary className="cursor-pointer text-[13px] font-extrabold">{t("case.sumChrono")}</summary>
        <p className="m-0 mt-1.5 text-[13px] whitespace-pre-wrap text-soft">{k.chronologyText}</p>
      </details>
      <details className="group rounded-xl bg-canvas px-3 py-2" open>
        <summary className="cursor-pointer text-[13px] font-extrabold">
          {t("case.sumSolution")} · {t(`enums.solutionType.${k.solutionType}`)} · {fmtDate(k.solutionDate, locale)}
        </summary>
        <p className="m-0 mt-1.5 text-[13px] whitespace-pre-wrap text-soft">{k.solutionText}</p>
      </details>
      {row(t("case.rootCat"), k.rootCauseCategory ? t(`enums.rootCause.${k.rootCauseCategory}`) : "")}
      {row(t("case.rootCause"), k.rootCause ?? "")}
    </Card>
  );
}

export default async function CasePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("case", "V");
  const { t, locale, dict } = await getI18n();
  const { code } = await params;

  const [base] = await db
    .select({ id: complaints.id })
    .from(complaints)
    .where(withVisibility(user, "case", eq(complaints.code, decodeURIComponent(code).slice(0, 20))));
  const c = base
    ? await db.query.complaints.findFirst({
        where: eq(complaints.id, base.id),
        with: {
          patient: true,
          branch: true,
          owner: { columns: { id: true, name: true } },
          createdBy: { columns: { name: true } },
          members: { with: { user: { columns: { id: true, name: true, team: true, leaveUntil: true, weeklyOff: true } }, addedBy: { columns: { name: true } } } },
          stageLog: { with: { contact: { columns: { name: true, team: true } } }, orderBy: asc(stageLog.createdAt) },
          posts: { with: { author: { columns: { id: true, name: true } } }, orderBy: asc(complaintPosts.createdAt) },
          completion: true,
          compensations: {
            with: { requestedBy: { columns: { name: true } }, decidedBy: { columns: { name: true } }, handledBy: { columns: { name: true } }, approverUser: { columns: { name: true } } },
            orderBy: desc(compensations.createdAt),
          },
        },
      })
    : null;
  if (!c) {
    return (
      <Card className="flex flex-col items-start gap-3">
        <p className="m-0 text-sm text-muted">{t("case.notFound")}</p>
        <Link href="/" className="inline-flex min-h-11 items-center text-sm font-bold text-brand sm:min-h-0">
          ← {t("case.back")}
        </Link>
      </Card>
    );
  }
  // Older cases got a copy of the logged chronology as the reporter's first post; the chronology card already shows it.
  c.posts = c.posts.filter((p) => !(p.tag === "chronology" && p.authorId === c.createdById && p.createdAt.getTime() === c.createdAt.getTime()));

  const perms = user.role.permissions;
  const open = c.status === "open";
  const see = (card: ModuleKey) => can(perms, card, "V");
  const canMembers = open && can(perms, "caseMembers", "E");
  const canClose = open && can(perms, "case", "A");
  // Fixing the closing report of a closed case (same right as the verification queue).
  const canEditReport = !open && !!c.completion && can(perms, "perfTax", "E");
  // Header corrections: anyone who may edit the case while it is open; Patrel also after closing.
  const canEditInfo = can(perms, "case", "E") && (open || user.team === "patrel");
  const infoBranches = canEditInfo ? (await branchesForUser(user, true)).map((b) => ({ id: b.id, name: b.name })) : [];
  if (canEditInfo && !infoBranches.some((b) => b.id === c.branchId)) infoBranches.push({ id: c.branch.id, name: c.branch.name });
  const caseInfo: CaseInfo = {
    summary: c.summary,
    source: c.source,
    category: c.category,
    priority: c.priority,
    severity: c.severity,
    branchId: c.branchId,
    treatmentDate: c.treatmentDate ?? "",
    patient: { name: c.patient.name, phone: c.patient.phone ?? "", mrNumber: c.patient.mrNumber ?? "", unidentified: c.patient.unidentified },
  };
  const stages = list(dict, "enums.stage");
  const now = new Date();
  const myInvite = c.members.find((m) => m.userId === user.id && m.pending);
  const doneDays = SLA_DAYS[c.severity];

  const slaCard = (due: Date, doneAt: Date | null) => {
    const state = slaState(due, doneAt, now);
    const dur = fmtDuration(due.getTime() - now.getTime(), t);
    const text = doneAt ? (state === "done" ? t("sla.onTime") : t("sla.late")) : state === "breach" ? t("sla.over", { t: dur }) : t("sla.left", { t: dur });
    return { state, text };
  };
  const res = slaCard(c.resolveDueAt, c.closedAt);

  const members = c.members.map((m) => ({ id: m.user.id, name: m.user.name, auto: m.auto, pending: m.pending, note: m.note }));
  const joined = c.members.filter((m) => !m.pending);

  // Progress: who contacted the patient at each step, and which side is handling the case.
  const lastLog = new Map(c.stageLog.map((l) => [l.stage, l]));
  const contactText = (l?: (typeof c.stageLog)[number]) => (l?.contact ? `${l.contact.name} · ${t(`enums.contact.${l.contact.team}`)}` : "");
  const stageInfo: StageInfo[] = stages.map((label, i) => {
    const log = lastLog.get(i);
    const reached = open ? i <= c.stage : true;
    const at = i === 0 ? c.createdAt : i === STAGE_CLOSED ? c.closedAt : (log?.createdAt ?? null);
    const target = i === STAGE_CLOSED ? doneDays : 0;
    return {
      label,
      meta: reached && at ? fmtDate(at, locale, true) : target ? t("case.target", { n: target }) : "",
      by: !reached ? "" : i === 0 ? `${t("case.by")} ${t("case.system")}` : contactText(log) ? `${t("case.by")} ${contactText(log)}` : "",
    };
  });
  const handler = lastLog.get(1)?.contact;
  // One entry per person, so the same person handling several steps is shown (and counted) once.
  const byPerson = new Map<string, string[]>();
  for (const i of [1, 2]) {
    const who = i <= c.stage || !open ? lastLog.get(i)?.contact?.name : undefined;
    if (who) byPerson.set(who, [...(byPerson.get(who) ?? []), stages[i]]);
  }
  const trail = [...byPerson].map(([name, steps]) => `${steps.join(" & ")}: ${name}`).join(" · ");
  const contacts = joined.filter((m) => m.user.team !== "management").map((m) => ({ id: m.user.id, label: `${m.user.name} · ${t(`enums.contact.${m.user.team}`)}` }));
  const progress: ProgressControl | null =
    canMembers && user.team === "patrel"
      ? {
          stages: stages.map((label, value) => ({ value, label })).filter((o) => o.value > c.stage && o.value < STAGE_CLOSED),
          contacts,
          defaultContact: contacts.find((x) => x.id === user.id)?.id ?? contacts[0]?.id ?? "",
        }
      : null;
  const postIds = c.posts.map((p) => p.id);
  const [files, boosts] = await Promise.all([
    db.select({ ...attachmentColumns, postId: attachments.postId }).from(attachments).where(eq(attachments.complaintId, c.id)).orderBy(asc(attachments.createdAt)),
    postIds.length
      ? db
          .select({ postId: postBoosts.postId, userId: users.id, name: users.name, emoji: postBoosts.emoji })
          .from(postBoosts)
          .innerJoin(users, eq(users.id, postBoosts.userId))
          .innerJoin(complaintPosts, eq(complaintPosts.id, postBoosts.postId))
          .where(eq(complaintPosts.complaintId, c.id))
          .orderBy(asc(postBoosts.createdAt))
      : Promise.resolve([]),
  ]);
  const postById = new Map(c.posts.map((p) => [p.id, p]));
  // Images shown inside a formatted post or the chronology are not listed again as files.
  const inlineIds = new Set([...docImageIds(c.chronology as RichNode | null), ...c.posts.flatMap((p) => docImageIds(p.doc as RichNode | null))]);
  const reactionsOf = (postId: string) => {
    const byEmoji = new Map<string, { emoji: string; names: string[]; mine: boolean }>();
    for (const b of boosts) {
      if (b.postId !== postId) continue;
      const r = byEmoji.get(b.emoji) ?? { emoji: b.emoji, names: [], mine: false };
      r.names.push(b.name);
      if (b.userId === user.id) r.mine = true;
      byEmoji.set(b.emoji, r);
    }
    return [...byEmoji.values()];
  };
  const systemText = (body: string) => {
    const i = body.indexOf(":");
    const key = body.slice(0, i);
    const arg = body.slice(i + 1);
    if (key === "progress") {
      const [n, team, ...name] = arg.split("|");
      const stage = stages[Number(n)] ?? n;
      return team ? t("case.progressBy", { stage, name: name.join("|"), role: t(`enums.contact.${team}`) }) : t("case.progressPost", { stage });
    }
    if (key === "called") return t("case.called", { name: arg });
    if (key === "pinged") return t("case.pinged", { name: arg });
    if (key === "merged") return t("case.merged", { source: t(`enums.source.${arg}`) });
    if (key === "joined") return t("case.joined", { name: arg });
    if (key === "left") return t("case.left", { name: arg });
    if (key === "handover") return t("case.handedOver", { name: arg });
    if (key === "closed") return t("case.closedPost", { score: arg });
    if (key === "verified") return t("case.verifiedPost", { name: arg });
    if (key === "edited") return t("caseInfo.editedPost", { name: arg });
    if (key === "identified") return t("caseInfo.identifiedPost", { name: arg });
    if (key === "score") {
      const [from, to, ...note] = arg.split("|");
      return t("score.post", { from, to, note: note.join("|") });
    }
    if (key === "comp") {
      const [state, type, total] = arg.split("|");
      return t(`comp.post.${state}`, { type: t(`comp.type.${type}`), total: rupiah(Number(total)) });
    }
    return body;
  };
  const posts: ThreadPost[] = c.posts.map((p) => {
    const parent = p.replyToId ? postById.get(p.replyToId) : null;
    return {
      id: p.id,
      system: p.kind === "system",
      author: p.author?.name ?? t("case.system"),
      mine: p.author?.id === user.id,
      time: fmtDate(p.createdAt, locale, true),
      edited: p.editedAt ? fmtDate(p.editedAt, locale, true) : null,
      body: p.kind === "system" ? systemText(p.body) : p.body,
      tag: p.tag,
      quote: parent ? { author: parent.author?.name ?? "", body: parent.body.slice(0, 160) } : null,
      doc: p.kind === "post" ? ((p.doc as RichNode | null) ?? null) : null,
      reactions: reactionsOf(p.id),
      files: files.filter((f) => f.postId === p.id && !inlineIds.has(f.id)),
    };
  });

  const [doctors, people, units, nodes, leave, urgent, summaryRow, unread] = await Promise.all([
    canClose || canEditReport ? doctorNames() : Promise.resolve([]),
    canMembers ? activeUsers() : Promise.resolve([]),
    canClose || canEditReport ? db.select().from(taxonomyUnits).where(eq(taxonomyUnits.active, true)).orderBy(asc(taxonomyUnits.position)) : Promise.resolve([]),
    // Retired nodes too: CompleteCase keeps only the ones the report already uses.
    canClose || canEditReport ? db.select().from(taxonomyNodes).orderBy(asc(taxonomyNodes.level), asc(taxonomyNodes.position)) : Promise.resolve([]),
    onLeaveIds(),
    getEmergency(),
    db
      .select({ s: caseSummaries, by: users.name })
      .from(caseSummaries)
      .leftJoin(users, eq(users.id, caseSummaries.generatedById))
      .where(eq(caseSummaries.complaintId, c.id))
      .then((r) => r[0]),
    db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, user.id), eq(notifications.complaintId, c.id), isNull(notifications.readAt)))
      .then((r) => r[0].n),
  ]);
  const aiData: AiSummaryData = summaryRow
    ? {
        content: summaryRow.s.content,
        meta: t("ai.meta", { date: fmtDate(summaryRow.s.generatedAt, locale, true), name: summaryRow.by ?? "-" }),
        newPosts: Math.max(0, c.posts.length - summaryRow.s.postCount),
      }
    : null;
  // Assigned people who are probably not in the office today.
  const away = joined
    .map((m) => ({ name: m.user.name, why: awayReason({ ...m.user, onLeave: leave.has(m.user.id) }, now) }))
    .filter((a): a is { name: string; why: "leave" | "dayoff" } => a.why !== null);
  const compItems: CompItem[] = c.compensations.map((x) => ({
    id: x.id,
    type: x.type,
    status: x.status,
    total: x.total,
    detail:
      x.type === "refund"
        ? t("comp.refundDetail", { inv: x.invoiceNo ?? "-", refund: rupiah(x.refundAmount), deposit: rupiah(x.depositAmount) })
        : t("comp.voucherDetail", { type: t(`comp.voucher.${x.voucherType}`), value: rupiah(x.voucherValue), date: x.validUntil ? fmtDate(x.validUntil, locale) : "-" }),
    reason: x.reason,
    requester: x.requestedBy.name,
    time: fmtDate(x.createdAt, locale, true),
    approver: x.approver,
    approverName: x.approverUser?.name ?? null,
    decidedBy: x.decidedBy?.name ?? null,
    decidedAt: x.decidedAt ? fmtDate(x.decidedAt, locale, true) : null,
    decisionNote: x.decisionNote,
    handledBy: x.handledBy?.name ?? null,
    doneAt: x.doneAt ? fmtDate(x.doneAt, locale, true) : null,
    canDecide: x.status === "pending" && (x.approverUserId ? x.approverUserId === user.id : user.role.key === COMP_APPROVER_ROLE[x.approver]),
    approveBlock: x.requestedById === user.id ? "comp.errSelf" : mayApprove(user.role.key, x.total) ? null : "comp.errLevel",
    canFinish: x.status === "approved" && user.role.key === COMP_HANDLER_ROLE[x.type],
  }));
  const caseFiles = files.filter((f) => !f.postId && !inlineIds.has(f.id));
  const chronoEdits = see("caseChrono")
    ? await db
        .select({ at: auditLog.createdAt, name: users.name })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.userId))
        .where(and(eq(auditLog.entityId, c.code!), eq(auditLog.entity, "complaint"), eq(auditLog.action, "edit_chronology")))
        .orderBy(desc(auditLog.createdAt))
        .limit(20)
    : [];
  const tagged = (tag: "chronology" | "solution") =>
    c.posts
      .filter((p) => p.tag === tag && p.kind === "post")
      .map((p) => `• ${fmtDate(p.createdAt, locale, true)} — ${p.author?.name ?? ""}: ${p.body}`)
      .join("\n");

  return (
    <>
      {unread ? <MarkCaseRead complaintId={c.id} /> : null}
      <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-[13px] font-bold text-muted">
            <Link href="/my-cases" className="inline-flex min-h-11 items-center text-brand sm:min-h-0">
              ← {t("case.back")}
            </Link>{" "}
            · {c.code} · {t("case.created", { date: fmtDate(c.createdAt, locale, true), name: c.createdBy.name })}
          </span>
          <h1 className="m-0 text-[26px] leading-tight font-extrabold max-sm:text-[20px]">{c.summary}</h1>
          <div className="flex flex-wrap gap-1.5">
            <Pill tone={c.severity}>{t(`enums.severity.${c.severity}`)}</Pill>
            <Pill tone={PRIORITY_TONE[c.priority]}>{t(`enums.priority.${c.priority}`)}</Pill>
            <Pill>{t(`enums.source.${c.source}`)}</Pill>
            <Pill>{t(`enums.category.${c.category}`)}</Pill>
            <Pill tone={open ? "brand" : "ok"}>{open ? stages[c.stage] : t("enums.closed")}</Pill>
          </div>
          <span className="text-sm text-soft">
            {c.patient.unidentified ? <Pill tone="warn" className="mr-1.5">{t("caseInfo.unidPill")}</Pill> : null}
            <strong>{c.patient.name}</strong>
            {c.patient.mrNumber ? ` · ${t("log.mr")} ${c.patient.mrNumber}` : ""}
            {c.patient.phone ? ` · ${c.patient.phone}` : ""} · {c.branch.name}
            {c.treatmentDate ? ` · ${t("case.patientLine")} ${fmtDate(c.treatmentDate, locale)}` : ""}
          </span>
        </div>
        <HeaderToolsRow>
          {canEditInfo ? <EditCaseInfo code={c.code!} info={caseInfo} branches={infoBranches} /> : null}
          <HeaderTools />
        </HeaderToolsRow>
      </div>

      {c.patient.unidentified ? (
        <Card className="flex flex-wrap items-center gap-3 !bg-warn-soft !py-3">
          <span className="flex min-w-[220px] flex-1 flex-col">
            <strong className="text-sm text-warn">{t("caseInfo.unidTitle")}</strong>
            <span className="text-[13px] text-soft">{t("caseInfo.unidText")}</span>
          </span>
          {canEditInfo ? <EditCaseInfo code={c.code!} info={caseInfo} branches={infoBranches} identify /> : null}
        </Card>
      ) : null}

      {see("caseScore") && c.completion ? (
        <Card className="flex flex-wrap items-center gap-4 !bg-ok-soft">
          <span className="text-[34px] leading-none font-extrabold text-ok">{c.completion.scoreTotal}</span>
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-extrabold text-ok">
              {t("case.closedBanner")} · {t("case.score")} {c.completion.scoreTotal}/100 · {t("case.closedOn", { date: fmtDate(c.closedAt, locale, true) })}
            </span>
            <span className="text-[13px] text-soft">
              {t("case.scoreParts", {
                s: c.completion.scoreSolution,
                c: c.completion.scoreFeedback,
                a: c.completion.scoreCompleteness,
                b: c.completion.scoreResolved,
              })}
              {c.completion.scoreEditedAt ? ` · ${t("score.edited", { date: fmtDate(c.completion.scoreEditedAt, locale, true) })}` : ""}
            </span>
          </span>
          {user.role.key === SCORE_EDITOR_ROLE ? (
            <span className="ml-auto">
              <EditScore
                code={c.code!}
                score={{ solution: c.completion.scoreSolution, feedback: c.completion.scoreFeedback, completeness: c.completion.scoreCompleteness, resolved: c.completion.scoreResolved }}
              />
            </span>
          ) : null}
        </Card>
      ) : null}

      {open && away.length ? (
        <Card className="flex flex-wrap items-center gap-2 !bg-warn-soft !py-3 text-sm">
          <strong>⚠ {t("away.title")}</strong>
          <span className="text-soft">{away.map((a) => `${a.name} (${t(`away.${a.why}`)})`).join(", ")}</span>
          {urgent ? <span className="w-full text-[13px] font-semibold">{t("away.urgent", urgent)}</span> : null}
        </Card>
      ) : null}

      {open && c.callbackDueAt && c.stage === 0 ? (
        <Card className="flex flex-wrap items-center gap-2 !bg-[#FFF8E8] !py-3 text-sm">
          <strong>📞 {t("case.callbackDue", { time: fmtDate(c.callbackDueAt, locale, true) })}</strong>
          {c.callbackDueAt < now ? <Pill tone="breach">{t("case.callbackLate")}</Pill> : null}
        </Card>
      ) : null}
      {open && c.callbackNote && c.stage === 0 ? (
        <Card className="!bg-[#FFF8E8] !py-3 text-sm">
          <strong>📞 {t("case.callbackNote")}</strong> <span className="whitespace-pre-wrap">{c.callbackNote}</span>
        </Card>
      ) : null}

      {myInvite && open ? (
        <Card className="flex flex-wrap items-center gap-3 !bg-[#FFF8E8]">
          <span className="flex min-w-[220px] flex-1 flex-col">
            <span className="text-sm font-extrabold">{t("case.calledYou", { name: myInvite.addedBy?.name ?? t("case.system") })}</span>
            {myInvite.note ? <span className="text-[13px] text-soft">“{myInvite.note}”</span> : null}
          </span>
          <JoinCaseButton code={c.code!} />
        </Card>
      ) : null}

      {see("caseMembers") ? (
        <Card className="flex flex-col gap-4">
          <MembersBar code={c.code!} meId={user.id} members={members} ownerId={c.owner?.id ?? null} people={people.map((p) => ({ id: p.id, name: p.name, roleName: p.roleName }))} canEdit={canMembers} />
          <ProgressBar code={c.code!} progress={progress} stage={open ? c.stage : 4} stages={stageInfo} handle={handler ? t("case.handleBy", { role: t(`enums.contact.${handler.team}`) }) : ""} trail={trail} />
        </Card>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {!see("caseChrono") ? null : c.chronology || c.chronologyText ? (
            <ChronologyCard
              code={c.code!}
              doc={(c.chronology as RichNode | null) ?? null}
              text={c.chronologyText}
              canEdit={canEditInfo}
              edits={chronoEdits.map((e) => ({ name: e.name ?? t("case.system"), time: fmtDate(e.at, locale, true) }))}
            >
              <AttachmentList files={caseFiles} />
            </ChronologyCard>
          ) : caseFiles.length ? (
            <Card className="flex flex-col gap-2">
              <h2 className="m-0 text-base font-extrabold">{t("files.title")}</h2>
              <AttachmentList files={caseFiles} />
            </Card>
          ) : null}
          {see("caseThread") ? <Thread code={c.code!} posts={posts} members={joined.map((m) => m.user.name)} canPost={open} canTag={open && can(perms, "caseThread", "E")} /> : null}
        </div>

        <div className="flex flex-col gap-4">
          {see("caseAi") && (aiEnabled() || aiData) ? <AiSummaryCard code={c.code!} data={aiData} /> : null}
          {(see("caseSla")
            ? [
            { title: t("case.slaDone", { sev: t(`enums.severity.${c.severity}`), n: doneDays }), sla: res, due: c.resolveDueAt, note: c.closedAt ? t("case.closedOn", { date: fmtDate(c.closedAt, locale, true) }) : "" },
              ]
            : []
          ).map((s) => (
            <Card key={s.title} className="flex flex-col gap-1.5 !p-4">
              <span className="text-[13px] font-bold text-soft">{s.title}</span>
              <Pill tone={SLA_TONE[s.sla.state]} className="self-start">
                {s.sla.text}
              </Pill>
              <span className="text-xs text-muted">
                {t("case.dueOn", { date: fmtDate(s.due, locale, true) })}
                {s.note ? ` · ${s.note}` : ""}
              </span>
            </Card>
          ))}
          {see("caseScore") && c.completion ? <CompletionSummary k={c.completion} /> : null}
          {canEditReport && c.completion ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {c.completion.verifiedAt ? null : <VerifyButton complaintId={c.id} />}
              <CompleteCase
                code={c.code!}
                doctors={doctors}
                units={units.map((u) => ({ id: u.id, name: u.name }))}
                nodes={nodes.map((n) => ({ id: n.id, parentId: n.parentId, level: n.level, label: n.label, position: n.position, active: n.active }))}
                initial={{ source: c.source, severity: c.severity, priority: c.priority, treatmentDate: c.treatmentDate ?? "", chronologyText: "", solutionText: "", compTotal: c.compensations.filter((x) => x.status !== "rejected").reduce((sum, x) => sum + x.total, 0) }}
                edit={{ value: completionInput(c.completion, c), openNow: (await searchParams).ubah === "1" }}
                aiOn={aiEnabled()}
              />
            </div>
          ) : null}
          {see("caseComp") ? <CompensationCard code={c.code!} items={compItems} canRequest={open && can(perms, "caseComp", "E")} /> : null}
          {canClose ? (
            <CompleteCase
              code={c.code!}
              doctors={doctors}
              units={units.map((u) => ({ id: u.id, name: u.name }))}
              nodes={nodes.map((n) => ({ id: n.id, parentId: n.parentId, level: n.level, label: n.label, position: n.position, active: n.active }))}
              initial={{
                source: c.source,
                severity: c.severity,
                priority: c.priority,
                treatmentDate: c.treatmentDate ?? "",
                chronologyText: tagged("chronology") || c.chronologyText,
                solutionText: tagged("solution"),
                compTotal: c.compensations.filter((x) => x.status !== "rejected").reduce((sum, x) => sum + x.total, 0),
              }}
              aiOn={aiEnabled()}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
