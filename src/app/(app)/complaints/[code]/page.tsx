import Link from "next/link";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { RichText } from "@/components/rich-text";
import { JoinCaseButton } from "@/components/call-out";
import { AttachmentList } from "@/components/file-attach";
import { Card, PRIORITY_TONE, Pill, SLA_TONE } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, fmtDuration, list } from "@/i18n/shared";
import { SLA_DAYS, STAGE_SOLUTION_SENT, awayReason, rupiah, slaState } from "@/lib/domain";
import { COMP_APPROVER_ROLE, COMP_HANDLER_ROLE, can } from "@/lib/rbac";
import { attachmentColumns } from "@/server/attachments";
import type { RichNode } from "@/lib/rich";
import { activeUsers } from "@/server/queries";
import { getEmergency, onLeaveIds } from "@/server/away";
import { requirePermission, withVisibility } from "@/server/session";
import { CompleteCase, MembersBar, ProgressBar, Thread, type ProgressControl, type StageInfo, type ThreadPost } from "./case-client";
import { CompensationCard, type CompItem } from "./compensation";
import { AiSummaryCard, type AiSummaryData } from "./ai-summary";
import { aiEnabled } from "@/server/ai-summary";

const { complaints, complaintPosts, stageLog, taxonomyUnits, taxonomyNodes, attachments, postBoosts, users, completions, compensations, caseSummaries } = schema;

export default async function CasePage({ params }: { params: Promise<{ code: string }> }) {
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
            with: { requestedBy: { columns: { name: true } }, decidedBy: { columns: { name: true } }, handledBy: { columns: { name: true } } },
            orderBy: desc(compensations.createdAt),
          },
        },
      })
    : null;
  if (!c) {
    return (
      <Card className="flex flex-col items-start gap-3">
        <p className="m-0 text-sm text-muted">{t("case.notFound")}</p>
        <Link href="/" className="text-sm font-bold text-brand">
          ← {t("case.back")}
        </Link>
      </Card>
    );
  }

  const perms = user.role.permissions;
  const open = c.status === "open";
  const canEdit = open && can(perms, "case", "E");
  const canClose = open && can(perms, "case", "A");
  const stages = list(dict, "enums.stage");
  const now = new Date();
  const myInvite = c.members.find((m) => m.userId === user.id && m.pending);
  const [solDays, doneDays] = SLA_DAYS[c.severity];

  const slaCard = (due: Date, doneAt: Date | null) => {
    const state = slaState(due, doneAt, now);
    const dur = fmtDuration(due.getTime() - now.getTime(), t);
    const text = doneAt ? (state === "done" ? t("sla.onTime") : t("sla.late")) : state === "breach" ? t("sla.over", { t: dur }) : t("sla.left", { t: dur });
    return { state, text };
  };
  const sol = slaCard(c.solutionDueAt, c.solutionSentAt);
  const res = slaCard(c.resolveDueAt, c.closedAt);

  const members = c.members.map((m) => ({ id: m.user.id, name: m.user.name, auto: m.auto, pending: m.pending, note: m.note }));
  const joined = c.members.filter((m) => !m.pending);

  // Progress: who contacted the patient at each step, and which side is handling the case.
  const lastLog = new Map(c.stageLog.map((l) => [l.stage, l]));
  const contactText = (l?: (typeof c.stageLog)[number]) => (l?.contact ? `${l.contact.name} · ${t(`enums.contact.${l.contact.team}`)}` : "");
  const stageInfo: StageInfo[] = stages.map((label, i) => {
    const log = lastLog.get(i);
    const reached = open ? i <= c.stage : true;
    const at = i === 0 ? c.createdAt : i === 4 ? c.closedAt : (log?.createdAt ?? null);
    const target = i === STAGE_SOLUTION_SENT ? solDays : i === 4 ? doneDays : 0;
    return {
      label,
      meta: reached && at ? fmtDate(at, locale, true) : target ? t("case.target", { n: target }) : "",
      by: !reached ? "" : i === 0 ? `${t("case.by")} ${t("case.system")}` : contactText(log) ? `${t("case.by")} ${contactText(log)}` : "",
    };
  });
  const handler = (lastLog.get(STAGE_SOLUTION_SENT) ?? lastLog.get(1))?.contact;
  const trail = [1, 2, 3]
    .filter((i) => i <= c.stage && lastLog.get(i)?.contact)
    .map((i) => `${stages[i]}: ${lastLog.get(i)!.contact!.name}`)
    .join(" · ");
  const contacts = joined.filter((m) => m.user.team !== "management").map((m) => ({ id: m.user.id, label: `${m.user.name} · ${t(`enums.contact.${m.user.team}`)}` }));
  const progress: ProgressControl | null =
    canEdit && user.team === "patrel"
      ? {
          stages: stages.map((label, value) => ({ value, label })).filter((o) => o.value > c.stage && o.value <= STAGE_SOLUTION_SENT),
          contacts,
          defaultContact: contacts.find((x) => x.id === user.id)?.id ?? contacts[0]?.id ?? "",
        }
      : null;
  const postIds = c.posts.map((p) => p.id);
  const [files, boosts] = await Promise.all([
    db.select({ ...attachmentColumns, postId: attachments.postId }).from(attachments).where(eq(attachments.complaintId, c.id)).orderBy(asc(attachments.createdAt)),
    postIds.length
      ? db
          .select({ postId: postBoosts.postId, userId: users.id, name: users.name })
          .from(postBoosts)
          .innerJoin(users, eq(users.id, postBoosts.userId))
          .innerJoin(complaintPosts, eq(complaintPosts.id, postBoosts.postId))
          .where(eq(complaintPosts.complaintId, c.id))
          .orderBy(asc(postBoosts.createdAt))
      : Promise.resolve([]),
  ]);
  const postById = new Map(c.posts.map((p) => [p.id, p]));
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
    if (key === "merged") return t("case.merged", { source: t(`enums.source.${arg}`) });
    if (key === "joined") return t("case.joined", { name: arg });
    if (key === "left") return t("case.left", { name: arg });
    if (key === "handover") return t("case.handedOver", { name: arg });
    if (key === "closed") return t("case.closedPost", { score: arg });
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
      body: p.kind === "system" ? systemText(p.body) : p.body,
      tag: p.tag,
      quote: parent ? { author: parent.author?.name ?? "", body: parent.body.slice(0, 160) } : null,
      boosts: boosts.filter((b) => b.postId === p.id).map((b) => b.name),
      boostedByMe: boosts.some((b) => b.postId === p.id && b.userId === user.id),
      files: files.filter((f) => f.postId === p.id),
    };
  });

  const [doctors, people, units, nodes, leave, urgent, summaryRow] = await Promise.all([
    canClose
      ? db
          .selectDistinct({ name: completions.doctorName })
          .from(completions)
          .where(and(isNotNull(completions.doctorName), sql`${completions.doctorName} <> ''`))
          .orderBy(asc(completions.doctorName))
          .limit(300)
      : Promise.resolve([]),
    canEdit ? activeUsers() : Promise.resolve([]),
    canClose ? db.select().from(taxonomyUnits).where(eq(taxonomyUnits.active, true)).orderBy(asc(taxonomyUnits.position)) : Promise.resolve([]),
    canClose ? db.select().from(taxonomyNodes).where(eq(taxonomyNodes.active, true)).orderBy(asc(taxonomyNodes.level), asc(taxonomyNodes.position)) : Promise.resolve([]),
    onLeaveIds(),
    getEmergency(),
    db
      .select({ s: caseSummaries, by: users.name })
      .from(caseSummaries)
      .leftJoin(users, eq(users.id, caseSummaries.generatedById))
      .where(eq(caseSummaries.complaintId, c.id))
      .then((r) => r[0]),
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
    decidedBy: x.decidedBy?.name ?? null,
    decisionNote: x.decisionNote,
    handledBy: x.handledBy?.name ?? null,
    canDecide: x.status === "pending" && user.role.key === COMP_APPROVER_ROLE[x.approver],
    canFinish: x.status === "approved" && user.role.key === COMP_HANDLER_ROLE[x.type],
  }));
  const caseFiles = files.filter((f) => !f.postId);
  const tagged = (tag: "chronology" | "solution") =>
    c.posts
      .filter((p) => p.tag === tag && p.kind === "post")
      .map((p) => `• ${fmtDate(p.createdAt, locale, true)} — ${p.author?.name ?? ""}: ${p.body}`)
      .join("\n");

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-[13px] font-bold text-muted">
            <Link href="/my-cases" className="text-brand">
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
            <strong>{c.patient.name}</strong>
            {c.patient.mrNumber ? ` · ${t("log.mr")} ${c.patient.mrNumber}` : ""}
            {c.patient.phone ? ` · ${c.patient.phone}` : ""} · {c.branch.name}
            {c.treatmentDate ? ` · ${t("case.patientLine")} ${fmtDate(c.treatmentDate, locale)}` : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <HeaderTools />
        </div>
      </div>

      {c.completion ? (
        <Card className="flex flex-wrap items-center gap-4 !bg-ok-soft">
          <span className="text-[34px] leading-none font-extrabold text-ok">{c.completion.scoreTotal}</span>
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-extrabold text-ok">
              {t("case.closedBanner")} · {t("case.score")} {c.completion.scoreTotal}/100 · {t("case.closedOn", { date: fmtDate(c.closedAt, locale, true) })}
            </span>
            <span className="text-[13px] text-soft">
              {t("case.scoreParts", {
                a: c.completion.scoreCompleteness,
                b: c.completion.scoreSolution,
                c: c.completion.scoreResolved,
                d: c.completion.scoreFeedback,
              })}
            </span>
          </span>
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

      {myInvite && open ? (
        <Card className="flex flex-wrap items-center gap-3 !bg-[#FFF8E8]">
          <span className="flex min-w-[220px] flex-1 flex-col">
            <span className="text-sm font-extrabold">{t("case.calledYou", { name: myInvite.addedBy?.name ?? t("case.system") })}</span>
            {myInvite.note ? <span className="text-[13px] text-soft">“{myInvite.note}”</span> : null}
          </span>
          <JoinCaseButton code={c.code!} />
        </Card>
      ) : null}

      <Card className="flex flex-col gap-4">
        <MembersBar code={c.code!} meId={user.id} members={members} ownerId={c.owner?.id ?? null} people={people.map((p) => ({ id: p.id, name: p.name, roleName: p.roleName }))} canEdit={canEdit} />
        <ProgressBar stage={open ? c.stage : 5} stages={stageInfo} handle={handler ? t("case.handleBy", { role: t(`enums.contact.${handler.team}`) }) : ""} trail={trail} />
      </Card>

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {c.chronology ? (
            <Card className="flex flex-col gap-2">
              <h2 className="m-0 text-base font-extrabold">{t("case.chronology")}</h2>
              <RichText doc={c.chronology as RichNode} />
              <AttachmentList files={caseFiles} />
            </Card>
          ) : caseFiles.length ? (
            <Card className="flex flex-col gap-2">
              <h2 className="m-0 text-base font-extrabold">{t("files.title")}</h2>
              <AttachmentList files={caseFiles} />
            </Card>
          ) : null}
          <Thread code={c.code!} posts={posts} members={joined.map((m) => m.user.name)} canPost={open} canTag={canEdit} progress={progress} />
        </div>

        <div className="flex flex-col gap-4">
          {aiEnabled() || aiData ? <AiSummaryCard code={c.code!} data={aiData} /> : null}
          {[
            { title: t("case.slaSol", { sev: t(`enums.severity.${c.severity}`), n: solDays }), sla: sol, due: c.solutionDueAt, note: c.solutionSentAt ? t("case.solutionSent", { date: fmtDate(c.solutionSentAt, locale, true) }) : t("case.notSent") },
            { title: t("case.slaDone", { sev: t(`enums.severity.${c.severity}`), n: doneDays }), sla: res, due: c.resolveDueAt, note: c.closedAt ? t("case.closedOn", { date: fmtDate(c.closedAt, locale, true) }) : "" },
          ].map((s) => (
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
          <CompensationCard code={c.code!} items={compItems} canRequest={canEdit} />
          {canClose ? (
            <CompleteCase
              code={c.code!}
              doctors={doctors.map((d) => d.name!).filter(Boolean)}
              units={units.map((u) => ({ id: u.id, name: u.name }))}
              nodes={nodes.map((n) => ({ id: n.id, parentId: n.parentId, level: n.level, label: n.label, position: n.position, active: n.active }))}
              initial={{
                source: c.source,
                severity: c.severity,
                priority: c.priority,
                treatmentDate: c.treatmentDate ?? "",
                chronologyText: tagged("chronology") || c.chronologyText,
                solutionText: tagged("solution"),
              }}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
