import Link from "next/link";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { CallOutHost, CallOutTrigger, JoinCaseButton } from "@/components/call-out";
import { HeaderTools, loadNotifications } from "@/components/header-tools";
import { Avatar, AvatarStack, Card, Kpi, PageHeader, Pill, PRIORITY_TONE, SLA_TONE, btnCls, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, fmtDuration, list } from "@/i18n/shared";
import { rupiah } from "@/lib/domain";
import { dtf } from "@/lib/intl";
import { can, canSeeReplyFlows, hasCards, type ModuleKey } from "@/lib/rbac";
import { activeUsers, fetchComplaints, slaInfo, type ComplaintRow } from "@/server/queries";
import { avg, frtStats, type FrtFlow } from "@/server/frt";
import { compensationTodo } from "@/server/compensation";
import { requirePermission } from "@/server/session";

const { complaints, complaintMembers, notifications, users } = schema;

const TABS = ["all", "mine", "called"] as const;

export default async function MyCasesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("mine");
  const sp = await searchParams;
  const tab = TABS.find((x) => x === sp.tab) ?? "all";
  const { t, locale, dict } = await getI18n();
  const now = new Date();
  const since = new Date(now.getTime() - 30 * 86_400_000);

  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const canOpen = can(perms, "case", "V");
  const canCallOut = can(perms, "caseMembers", "E");
  const flows = canSeeReplyFlows(user.role.key);
  const caller = alias(users, "caller");

  const [mine, team, recent, calledRows, inbox, invites, people] = await Promise.all([
    fetchComplaints(user, { mod: "mine", status: "open", mine: true, order: "due" }),
    fetchComplaints(user, { mod: "mine", status: "open", order: "due" }),
    fetchComplaints(user, { mod: "mine", from: since }),
    db
      .select({ id: complaintMembers.complaintId })
      .from(complaintMembers)
      .where(and(eq(complaintMembers.userId, user.id), eq(complaintMembers.calledOut, true))),
    loadNotifications(user.id, 6).then(async (rows) => {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt), ne(notifications.kind, "callout"), ne(notifications.kind, "handover")));
      return { rows: rows.filter((r) => !r.readAt && r.kind !== "callout" && r.kind !== "handover"), unread: n };
    }),
    // Call outs waiting for an answer: shown until the user joins or is removed.
    db
      .select({ code: complaints.code, summary: complaints.summary, note: complaintMembers.note, at: complaintMembers.createdAt, by: caller.name })
      .from(complaintMembers)
      .innerJoin(complaints, eq(complaints.id, complaintMembers.complaintId))
      .leftJoin(caller, eq(caller.id, complaintMembers.addedById))
      .where(and(eq(complaintMembers.userId, user.id), eq(complaintMembers.pending, true), eq(complaints.status, "open")))
      .orderBy(desc(complaintMembers.createdAt)),
    canCallOut ? activeUsers() : Promise.resolve([]),
  ]);
  const [compTodo, handovers, frt] = await Promise.all([
    compensationTodo(user),
    // Handovers stay in "Needs your action" until they are read.
    db.query.notifications.findMany({
      where: and(eq(notifications.userId, user.id), eq(notifications.kind, "handover"), isNull(notifications.readAt)),
      with: { actor: { columns: { name: true } }, complaint: { columns: { code: true, summary: true } } },
      orderBy: desc(notifications.createdAt),
      limit: 10,
    }),
    // First Reply Time over the cases of the last 30 days: only the user's own figures here
    // (the per-role / per-person table lives on Patrel's Performance).
    frtStats(recent.map((r) => r.id)),
  ]);
  const mySamples = frt.samples.filter((s) => s.userId === user.id);
  const myFrt = avg(mySamples.map((s) => s.ms));
  const myFlow = (flow: FrtFlow) => avg(mySamples.filter((s) => s.flow === flow).map((s) => s.ms));
  const mySkipped = [...(frt.skipped.get(user.id)?.flows.values() ?? [])].reduce((a, n) => a + n, 0);
  const dur = (ms: number | null) => (ms === null ? "—" : fmtDuration(ms, t));
  const called = new Set(calledRows.map((r) => r.id));
  // Search by patient name (or case code) in the team list.
  const needle = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const match = (r: ComplaintRow) => !needle || r.patientName.toLowerCase().includes(needle) || (r.code ?? "").toLowerCase().includes(needle);
  const tabRows = { all: team.filter(match), mine: mine.filter(match), called: team.filter((r) => called.has(r.id) && match(r)) };
  const tabLink = (k: string, extra: Record<string, string> = {}) =>
    `/my-cases?${new URLSearchParams({ tab, ...(needle ? { q: sp.q!.trim() } : {}), ...extra, ...(k ? { tab: k } : {}) })}`;

  const stages = list(dict, "enums.stage");
  const activeDue = (r: ComplaintRow) => r.resolveDueAt;
  const overdue = mine.filter((r) => activeDue(r) < now).length;
  const dueToday = mine.filter((r) => {
    const left = activeDue(r).getTime() - now.getTime();
    return left >= 0 && left <= 86_400_000;
  }).length;

  // Long lists render the first rows only (a Patrel account can see hundreds of open cases).
  const ROW_LIMIT = 100;
  const tabAll = tabRows[tab];
  const shown = sp.all === "1" ? tabAll : tabAll.slice(0, ROW_LIMIT);
  const branchTotal = new Map<string, number>();
  for (const r of tabAll) branchTotal.set(r.branchName, (branchTotal.get(r.branchName) ?? 0) + 1);
  const byBranch = new Map<string, ComplaintRow[]>();
  for (const r of shown) {
    const list = byBranch.get(r.branchName);
    if (list) list.push(r);
    else byBranch.set(r.branchName, [r]);
  }

  const caseRow = (r: ComplaintRow) => {
    const sla = slaInfo(r, t, now);
    const body = (
      <>
        <span className="flex min-w-[220px] flex-1 flex-col">
          <span className="text-sm font-bold">
            {dtf(locale === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(r.createdAt)} - {r.patientName}
          </span>
          <span className="text-sm">{r.summary}</span>
          <span className="text-xs text-muted">
            {r.code} · {r.branchName} · {t(`enums.source.${r.source}`)}
          </span>
        </span>
        <Pill tone={r.severity}>{t(`enums.severity.${r.severity}`)}</Pill>
        <Pill tone={PRIORITY_TONE[r.priority]}>{t(`enums.priority.${r.priority}`)}</Pill>
        <span className="w-[120px] text-xs font-semibold text-soft max-sm:w-auto">{stages[r.stage]}</span>
        <Pill tone={SLA_TONE[sla.state]}>{sla.text}</Pill>
        <span className="w-[90px] text-xs text-muted max-sm:w-auto">
          {r.postCount} {t("mine.comments")}
        </span>
        <AvatarStack names={r.memberNames} />
      </>
    );
    const rowCls = "flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5";
    return (
      <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl px-2 py-2.5 hover:bg-chip">
        {canOpen ? (
          <Link href={`/complaints/${r.code}`} className={rowCls}>
            {body}
          </Link>
        ) : (
          <div className={rowCls}>{body}</div>
        )}
        {canCallOut ? <CallOutTrigger code={r.code!} memberIds={r.memberIds} /> : null}
      </div>
    );
  };

  return (
    <CallOutHost people={people.map((p) => ({ id: p.id, name: p.name, roleName: p.roleName }))} meId={user.id}>
      <PageHeader title={t("mine.hello", { name: user.name.split(" ")[0] })} sub={t("mine.sub")} tools={<HeaderTools logButton />} />
      {!hasCards(perms, "mine") ? <NoCards text={t("common.noCards")} /> : null}

      {see("mineKpi") ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi value={mine.length} label={t("mine.kOpen")} />
          <Kpi value={dueToday} label={t("mine.kDue")} tone={dueToday ? "warn" : undefined} />
          <Kpi value={overdue} label={t("mine.kOver")} tone={overdue ? "danger" : undefined} />
          <Kpi value={dur(myFrt)} label={t("mine.kReply")} />
        </div>
      ) : null}

      {see("mineNeeds") && (invites.length || handovers.length || compTodo.length) ? (
        <Card className="flex flex-col gap-2 !bg-[#FFF8E8]">
          <h2 className="m-0 text-base font-extrabold">
            {t("mine.needs")} <span className="text-sm font-semibold text-muted">· {invites.length + handovers.length + compTodo.length}</span>
          </h2>
          {compTodo.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
              <span className="text-xl" aria-hidden>
                {x.type === "refund" ? "💸" : "🎟️"}
              </span>
              <span className="flex min-w-[200px] flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {t(x.status === "pending" ? "comp.todoApprove" : x.type === "refund" ? "comp.todoFin" : "comp.todoMkt", { type: t(`comp.type.${x.type}`), total: rupiah(x.total) })}
                </span>
                <span className="text-[13px] text-soft">“{x.reason}”</span>
                <span className="text-xs text-muted">
                  {x.code} · {x.summary} · {fmtDate(x.createdAt, locale, true)}
                </span>
              </span>
              {canOpen && x.code ? (
                <Link href={`/complaints/${x.code}`} className={btnCls("primary", "sm")}>
                  {t("mine.openCase")}
                </Link>
              ) : null}
            </div>
          ))}
          {handovers.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
              <Avatar name={n.actor?.name ?? "?"} />
              <span className="flex min-w-[200px] flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {t("mine.handed", { name: n.actor?.name ?? t("case.system") })} · {fmtDate(n.createdAt, locale, true)}
                  <Pill tone="special" className="!py-0.5 !text-[11px] max-sm:!text-xs">
                    {t("mine.mandatory")}
                  </Pill>
                </span>
                {n.note ? <span className="text-[13px] text-soft">“{n.note}”</span> : null}
                <span className="text-xs text-muted">
                  {n.complaint?.code} · {n.complaint?.summary}
                </span>
              </span>
              {canOpen && n.complaint?.code ? (
                <Link href={`/complaints/${n.complaint.code}`} className={btnCls("primary", "sm")}>
                  {t("mine.openCase")}
                </Link>
              ) : null}
            </div>
          ))}
          {invites.map((i) => (
            <div key={i.code} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
              <Avatar name={i.by ?? "?"} />
              <span className="flex min-w-[200px] flex-1 flex-col">
                <span className="text-sm font-semibold">
                  {t("mine.calledOut", { name: i.by ?? t("case.system") })} · {fmtDate(i.at, locale, true)}
                </span>
                {i.note ? <span className="text-[13px] text-soft">“{i.note}”</span> : null}
                <span className="text-xs text-muted">
                  {i.code} · {i.summary}
                </span>
              </span>
              {canOpen ? (
                <Link href={`/complaints/${i.code}`} className={btnCls("outline", "sm")}>
                  {t("mine.openCase")}
                </Link>
              ) : null}
              <JoinCaseButton code={i.code!} />
            </div>
          ))}
        </Card>
      ) : null}

      {see("mineInbox") && inbox.rows.length ? (
        <Card className="flex flex-col gap-2 !bg-[#FFF8E8]">
          <h2 className="m-0 text-base font-extrabold">
            {t("mine.inbox")} <span className="text-sm font-semibold text-muted">· {inbox.unread}</span>
          </h2>
          {inbox.rows.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
              <Avatar name={n.actor?.name ?? "?"} />
              <span className="flex min-w-[200px] flex-1 flex-col">
                <span className="text-sm font-semibold">{t(`enums.notif.${n.kind}`, { name: n.actor?.name ?? t("case.system") })}</span>
                <span className="text-xs text-muted">
                  {[n.complaint?.code, n.complaint?.summary, n.note, fmtDate(n.createdAt, locale, true)].filter(Boolean).join(" · ")}
                </span>
              </span>
              {n.complaint?.code && canOpen ? (
                <Link href={`/complaints/${n.complaint.code}`} className={btnCls("outline", "sm")}>
                  {t("mine.openCase")}
                </Link>
              ) : null}
            </div>
          ))}
        </Card>
      ) : null}

      {see("mineTeam") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col">
            <h2 className="m-0 text-base font-extrabold">{t("mine.teamTitle")}</h2>
            <span className="text-[13px] text-muted">{t("mine.teamSub")}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="tablist">
            {TABS.map((k) => (
              <Link
                key={k}
                role="tab"
                aria-selected={tab === k}
                scroll={false}
                href={tabLink(k)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold sm:min-h-9 ${tab === k ? "bg-brand text-white" : "bg-chip text-soft"}`}
              >
                {t(`mine.tab.${k}`)} <span className="font-extrabold">{tabRows[k].length}</span>
              </Link>
            ))}
          </div>
          <form action="/my-cases" className="flex flex-wrap items-center gap-2" role="search">
            <input type="hidden" name="tab" value={tab} />
            <input
              type="search"
              name="q"
              defaultValue={sp.q ?? ""}
              placeholder={t("mine.searchPh")}
              aria-label={t("mine.searchPh")}
              className="h-11 min-w-0 flex-1 rounded-full border border-line-strong bg-white px-4 text-base sm:max-w-80 sm:text-sm"
            />
            <button type="submit" className={btnCls("outline", "sm")}>
              {t("common.search")}
            </button>
            {needle ? (
              <Link href={`/my-cases?tab=${tab}`} scroll={false} className={btnCls("ghost", "sm")}>
                {t("history.reset")}
              </Link>
            ) : null}
          </form>
          {byBranch.size === 0 ? <p className="m-0 text-sm text-muted">{needle ? t("mine.searchEmpty") : t("mine.teamEmpty")}</p> : null}
          {[...byBranch].map(([branch, rows]) => (
            <div key={branch} className="flex flex-col gap-1">
              <span className="px-2 text-[11px] max-sm:text-xs font-extrabold tracking-wide text-muted uppercase">
                {branch} · {branchTotal.get(branch) ?? rows.length}
              </span>
              <div className="flex flex-col divide-y divide-[#EEF4F5]">{rows.map(caseRow)}</div>
            </div>
          ))}
          {shown.length < tabAll.length ? (
            <Link href={tabLink(tab, { all: "1" })} className={btnCls("outline", "sm") + " self-center"}>
              {t("common.showAll", { n: tabAll.length })}
            </Link>
          ) : null}
        </Card>
      ) : null}

      {see("mineFrt") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col">
            <h2 className="m-0 text-base font-extrabold">{t("mine.frtMineTitle")}</h2>
            <span className="text-[13px] text-muted">{t("mine.frtMineHint")}</span>
          </div>
          <div className={`grid gap-3 ${flows ? "sm:grid-cols-3" : ""}`}>
            {[
              { label: t("mine.myFrt"), v: dur(myFrt), note: t("mine.myCount", { n: mySamples.length, skip: mySkipped }) },
              ...(flows
                ? [
                    { label: t("mine.b2m"), v: dur(myFlow("b2m")), note: t("mine.b2mMine") },
                    { label: t("mine.m2b"), v: dur(myFlow("m2b")), note: t("mine.m2bMine") },
                  ]
                : []),
            ].map((c) => (
              <div key={c.label} className="flex flex-col gap-0.5 rounded-xl bg-canvas p-3">
                <span className="text-[13px] font-bold">{c.label}</span>
                <span className="text-2xl font-extrabold">{c.v}</span>
                <span className="text-xs text-muted">{c.note}</span>
              </div>
            ))}
          </div>
          <span className="text-xs text-muted">
            <strong>{t("mine.ruleTitle")}</strong> {t("mine.rule")}
          </span>
        </Card>
      ) : null}
    </CallOutHost>
  );
}
