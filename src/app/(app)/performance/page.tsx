import Link from "next/link";
import { and, asc, avg, count, desc, eq, gte, inArray, isNull, lt, lte, notInArray, sql, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { DateFilter } from "@/components/date-filter";
import { FilterBar } from "@/components/filter-bar";
import { HeaderTools } from "@/components/header-tools";
import { Avatar, Card, NoCards, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, fmtDuration } from "@/i18n/shared";
import { jakartaDay } from "@/lib/domain";
import { queryOf } from "@/lib/branch-filter";
import { DAY_RE, dayStart, insightParams, insightWindow } from "@/lib/period";
import { can } from "@/lib/rbac";
import { avg as avgMs, frtStats } from "@/server/frt";
import { countsAsComplaint } from "@/server/history";
import { branchesForUser, completionInput, doctorNames } from "@/server/queries";
import { aiEnabled } from "@/server/ai-summary";
import { requirePermission } from "@/server/session";
import { inWindow } from "@/server/window";
import { DailyReport, NoteInput, SampleTable } from "./perf-client";
import { CompleteCase, VerifyButton } from "../complaints/[code]/case-client";

const QUEUE_ROWS = 50;

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("perf");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  // Each card has its own access; data of a hidden card is never loaded.
  const perms = user.role.permissions;
  const see = { team: can(perms, "perfTeam", "V"), daily: can(perms, "perfDaily", "V"), frt: can(perms, "perfFrt", "V"), tax: can(perms, "perfTax", "V") };
  const edit = { team: can(perms, "perfTeam", "E"), daily: can(perms, "perfDaily", "E"), tax: can(perms, "perfTax", "E") };
  const today = jakartaDay();
  // The date filter: handling scores and first reply time.
  const win = insightWindow(sp, today);
  // Notes are kept per month: those of the period's last month.
  const month = win.keys[win.keys.length - 1];
  // The daily report has dates of its own (default: today).
  const rFrom = sp.rfrom && DAY_RE.test(sp.rfrom) ? sp.rfrom : today;
  const rTo = sp.rto && DAY_RE.test(sp.rto) && sp.rto >= rFrom ? sp.rto : rFrom;
  // "Dikirim" accumulates the daily samples from the 1st of the month up to the report's last day.
  const accFrom = `${rTo.slice(0, 7)}-01`;
  const rangeEnd = new Date(dayStart(rTo).getTime() + 86_400_000);
  const frtView = sp.frt === "person" ? "person" : "role";

  const { users, completions, complaints, branches, patients, surveySamples, surveyResponses, perfNotes, taxonomyNodes, taxonomyUnits, stageLog, compensations } = schema;
  const team = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.team, "patrel"), eq(users.active, true))).orderBy(asc(users.name));
  const teamIds = team.map((u) => u.id);
  const creator = alias(users, "creator");
  // The cases a checker may verify: those of their branches.
  const queueBranches = user.role.scope === "all" ? null : (await branchesForUser(user)).map((b) => b.id);
  const inQueue = queueBranches ? (queueBranches.length ? inArray(complaints.branchId, queueBranches) : sql`false`) : undefined;
  const dom = alias(taxonomyNodes, "dom");
  const cat = alias(taxonomyNodes, "cat");
  const [stats, samples, notes, rangeSamples, daySamples, cases, queue, accSamples, surveyCount, frtCases, waiting] = await Promise.all([
    see.team && teamIds.length
      ? db
          .select({
            id: completions.completedById,
            n: count(),
            sol: avg(completions.scoreSolution),
            comp: avg(completions.scoreCompleteness),
            done: avg(completions.scoreResolved),
            fb: avg(completions.scoreFeedback),
            total: avg(completions.scoreTotal),
          })
          .from(completions)
          .where(and(inArray(completions.completedById, teamIds), inWindow(completions.completedAt, win)))
          .groupBy(completions.completedById)
      : [],
    see.team && teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, win.from), lte(surveySamples.day, win.to), win.exDays.length ? notInArray(sql<number>`extract(dow from ${surveySamples.day}::date)::int`, win.exDays) : undefined, win.exMonths.length ? notInArray(sql<number>`extract(month from ${surveySamples.day}::date)::int`, win.exMonths) : undefined))
          .groupBy(surveySamples.userId)
      : [],
    see.team ? db.select().from(perfNotes).where(eq(perfNotes.month, month)) : [],
    see.daily && teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, rFrom), lte(surveySamples.day, rTo)))
          .groupBy(surveySamples.userId)
      : [],
    see.daily ? db.select().from(surveySamples).where(eq(surveySamples.day, rTo)) : [],
    see.daily
      ? db
          .select({
            code: complaints.code,
            source: complaints.source,
            status: complaints.status,
            summary: complaints.summary,
            branch: branches.name,
            patient: patients.name,
            creator: creator.name,
            doctor: completions.doctorName,
          })
          .from(complaints)
          .innerJoin(branches, eq(branches.id, complaints.branchId))
          .innerJoin(patients, eq(patients.id, complaints.patientId))
          .innerJoin(creator, eq(creator.id, complaints.createdById))
          .leftJoin(completions, eq(completions.complaintId, complaints.id))
          .where(and(gte(complaints.createdAt, dayStart(rFrom)), lt(complaints.createdAt, new Date(dayStart(rTo).getTime() + 86_400_000)), countsAsComplaint(complaints.id)))
          .orderBy(asc(complaints.createdAt))
          .limit(200)
      : [],
    see.tax
      ? db
          .select({
            id: complaints.id,
            code: complaints.code,
            summary: complaints.summary,
            branch: branches.name,
            unit: taxonomyUnits.name,
            dom: dom.label,
            cat: cat.label,
            at: completions.completedAt,
            k: completions,
            source: complaints.source,
            priority: complaints.priority,
            severity: complaints.severity,
            treatmentDate: complaints.treatmentDate,
            compTotal: sql<number>`(select coalesce(sum(${compensations.total}), 0) from ${compensations} where ${compensations.complaintId} = ${complaints.id} and ${compensations.status} <> 'rejected')`.mapWith(Number),
            // Who responded to the patient (stage "Direspons").
            contactedById: sql<string | null>`(select ${stageLog.contactedById} from ${stageLog} where ${stageLog.complaintId} = ${complaints.id} and ${stageLog.stage} = 1 order by ${stageLog.createdAt} limit 1)`,
          })
          .from(completions)
          .innerJoin(complaints, eq(complaints.id, completions.complaintId))
          .innerJoin(branches, eq(branches.id, complaints.branchId))
          .leftJoin(taxonomyUnits, eq(taxonomyUnits.id, completions.unitId))
          .leftJoin(dom, eq(dom.id, completions.domainId))
          .leftJoin(cat, eq(cat.id, completions.categoryId))
          .where(and(isNull(completions.verifiedAt), inQueue))
          // Longest waiting first: a case reaches Riwayat komplain only once it is verified.
          .orderBy(asc(completions.completedAt))
          .limit(QUEUE_ROWS)
      : [],
    see.daily && teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, accFrom), lte(surveySamples.day, rTo)))
          .groupBy(surveySamples.userId)
      : [],
    // Patients who actually filled the survey link (Hasil survei), within the report's dates.
    see.daily
      ? db
          .select({ n: count() })
          .from(surveyResponses)
          .where(and(gte(surveyResponses.submittedAt, dayStart(rFrom)), lt(surveyResponses.submittedAt, rangeEnd)))
          .then((r) => r[0]?.n ?? 0)
      : 0,
    see.frt
      ? db
          .select({ id: complaints.id })
          .from(complaints)
          .where(inWindow(complaints.createdAt, win))
          .orderBy(desc(complaints.createdAt))
          .limit(3000)
      : [],
    see.tax
      ? db
          .select({ n: count() })
          .from(completions)
          .innerJoin(complaints, eq(complaints.id, completions.complaintId))
          .where(and(isNull(completions.verifiedAt), inQueue))
          .then((r) => r[0]?.n ?? 0)
      : 0,
  ]);
  const [frt, taxNodes, taxUnits, responders, doctors] = await Promise.all([
    frtStats(frtCases.map((c) => c.id)),
    edit.tax && queue.length
      ? db
          .select({ id: taxonomyNodes.id, parentId: taxonomyNodes.parentId, level: taxonomyNodes.level, label: taxonomyNodes.label, position: taxonomyNodes.position, active: taxonomyNodes.active })
          .from(taxonomyNodes)
      : [],
    edit.tax && queue.length ? db.select({ id: taxonomyUnits.id, name: taxonomyUnits.name }).from(taxonomyUnits).orderBy(asc(taxonomyUnits.position)) : [],
    edit.tax && queue.length
      ? db
          .select({ id: users.id, name: users.name, hint: schema.roles.name })
          .from(users)
          .innerJoin(schema.roles, eq(schema.roles.id, users.roleId))
          .where(and(eq(users.active, true), sql`${users.team} <> 'management'`))
          .orderBy(asc(users.name))
      : [],
    edit.tax && queue.length ? doctorNames() : [],
  ]);
  const dur = (ms: number | null) => (ms === null ? "—" : fmtDuration(ms, t));
  type FrtRow = { key: string; name: string; role: string; flow: string; counted: number; skipped: number | null; avg: number | null };
  const frtRows: FrtRow[] = [];
  for (const flow of ["b2m", "m2b"] as const) {
    const fs = frt.samples.filter((s) => s.flow === flow);
    const groups = new Map<string, typeof fs>();
    for (const s of fs) {
      const k = frtView === "role" ? s.role : s.userId;
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    for (const [k, g] of groups) {
      frtRows.push({
        key: `${flow}-${k}`,
        name: frtView === "role" ? g[0].role : g[0].name,
        role: frtView === "role" ? "" : g[0].role,
        flow: t(`mine.${flow}`),
        counted: g.length,
        skipped: frtView === "role" ? null : (frt.skipped.get(k)?.flows.get(flow) ?? 0),
        avg: avgMs(g.map((s) => s.ms)),
      });
    }
  }
  const flowAvg = (flow: "b2m" | "m2b") => avgMs(frt.samples.filter((s) => s.flow === flow).map((s) => s.ms));
  const n = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(v));
  const r0 = (v: number | null) => (v === null ? "—" : String(Math.round(v)));
  const fmtN = (v: number) => v.toLocaleString(locale === "id" ? "id-ID" : "en-US");
  const rows = team.map((m) => {
    const s = stats.find((x) => x.id === m.id);
    const smp = samples.find((x) => x.id === m.id);
    return {
      ...m,
      cases: s?.n ?? 0,
      survey: smp && Number(smp.sent) ? fmtN(Number(smp.sent)) : "—",
      sol: n(s?.sol),
      comp: n(s?.comp),
      done: n(s?.done),
      fb: n(s?.fb),
      total: n(s?.total),
      note: notes.find((x) => x.userId === m.id)?.note ?? "",
    };
  });
  const report = rFrom === today && rTo === today ? {} : { rfrom: rFrom, rto: rTo };
  const frtHref = (v: string) => `/performance?${queryOf({ ...insightParams(win), ...report, frt: v })}#frt`;

  return (
    <>
      <PageHeader title="Patrel's Performance" sub={t("perf.sub")} tools={<HeaderTools />} />

      {!Object.values(see).some(Boolean) ? (
        <NoCards text={t("common.noCards")} />
      ) : null}

      {see.team || see.frt ? (
        <FilterBar hint={t("perf.filterHint")} resetHref={win.per !== "month" || win.exDays.length || win.exMonths.length ? `/performance?${queryOf({ ...report, frt: frtView })}` : undefined}>
          <DateFilter win={win} today={today} quarter />
        </FilterBar>
      ) : null}

      {see.team ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("perf.teamTitle")}</h2>
            <span className="text-[13px] text-muted">{t("perf.teamHint")}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  {["cName", "cCases", "cSurvey", "cSol", "cFb", "cComp", "cDone", "cScore", "cNote"].map((k) => (
                    <th key={k} className={cn("px-2 py-2 font-bold", k !== "cName" && k !== "cNote" && "text-center")}>
                      {t(`perf.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-[#EEF4F5]">
                    <td className="px-2 py-2">
                      <span className="flex items-center gap-2 font-bold">
                        <Avatar name={r.name} size={28} />
                        {r.name}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-center">{r.cases}</td>
                    <td className="px-2 py-2 text-center">{r.survey}</td>
                    <td className="px-2 py-2 text-center">{r0(r.sol)}</td>
                    <td className="px-2 py-2 text-center">{r0(r.fb)}</td>
                    <td className="px-2 py-2 text-center">{r0(r.comp)}</td>
                    <td className="px-2 py-2 text-center">{r0(r.done)}</td>
                    <td className={cn("px-2 py-2 text-center text-base font-extrabold", r.total !== null && r.total < 80 && "text-special")}>{r0(r.total)}</td>
                    <td className="min-w-56 px-2 py-2">{edit.team ? <NoteInput userId={r.id} month={month} value={r.note} /> : r.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length ? <p className="m-0 text-sm text-muted">{t("perf.noTeam")}</p> : null}
        </Card>
      ) : null}

      {see.daily ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
          <Card className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("perf.dailyTitle")}</h2>
              <span className="text-[13px] text-muted">{t("perf.dailyHint")}</span>
            </div>
            <DailyReport
              from={rFrom}
              to={rTo}
              samples={team.map((m) => ({
                name: m.name,
                sample: Number(rangeSamples.find((x) => x.id === m.id)?.sent ?? 0),
                acc: Number(accSamples.find((x) => x.id === m.id)?.sent ?? 0),
              }))}
              filled={surveyCount}
              cases={cases.map((c) => ({
                line: [t(`enums.source.${c.source}`), c.creator, c.branch, c.patient, c.doctor || "—", c.summary].join(" - "),
                status: c.status === "closed" ? "Solved" : "In Progress",
              }))}
            />
          </Card>
          <Card className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("perf.syncTitle", { day: fmtDate(rTo, locale) })}</h2>
              <span className="text-[13px] text-muted">{t("perf.syncHint")}</span>
            </div>
            <SampleTable
              day={rTo}
              canEdit={edit.daily}
              rows={team.map((m) => ({
                userId: m.id,
                name: m.name,
                sample: daySamples.find((x) => x.userId === m.id)?.sent ?? 0,
                // Month-to-date total before this day; the input of the day is added live.
                accBefore: Number(accSamples.find((x) => x.id === m.id)?.sent ?? 0) - (daySamples.find((x) => x.userId === m.id)?.sent ?? 0),
              }))}
            />
          </Card>
        </div>
      ) : null}

      {see.frt ? (
        <Card id="frt" className="flex scroll-mt-4 flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col">
              <h2 className="m-0 text-base font-extrabold">{t("mine.frtTitle")}</h2>
              <span className="text-[13px] text-muted">{t("mine.frtHint")}</span>
            </div>
            <span className="inline-flex rounded-full bg-chip p-1">
              {(["role", "person"] as const).map((v) => (
                <Link key={v} scroll={false} href={frtHref(v)} className={`inline-flex min-h-11 items-center rounded-full px-3 py-1 text-xs font-bold sm:min-h-0 ${frtView === v ? "bg-brand text-white" : "text-soft"}`}>
                  {t(`mine.by.${v}`)}
                </Link>
              ))}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { label: t("mine.b2m"), v: dur(flowAvg("b2m")), note: t("mine.b2mNote") },
              { label: t("mine.m2b"), v: dur(flowAvg("m2b")), note: t("mine.m2bNote") },
            ].map((c) => (
              <div key={c.label} className="flex flex-col gap-0.5 rounded-xl bg-canvas p-3">
                <span className="text-[13px] font-bold">{c.label}</span>
                <span className="text-2xl font-extrabold">{c.v}</span>
                <span className="text-xs text-muted">{c.note}</span>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <th className="border-b border-line px-2 py-2 font-bold">{frtView === "role" ? t("mine.cRole") : t("mine.cPerson")}</th>
                  <th className="border-b border-line px-2 py-2 font-bold">{t("mine.cFlow")}</th>
                  <th className="border-b border-line px-2 py-2 font-bold">{t("mine.cCounted")}</th>
                  {frtView === "person" ? <th className="border-b border-line px-2 py-2 font-bold">{t("mine.cSkipped")}</th> : null}
                  <th className="border-b border-line px-2 py-2 font-bold">{t("mine.cAvg")}</th>
                </tr>
              </thead>
              <tbody>
                {frtRows.map((r) => (
                  <tr key={r.key} className="border-b border-[#EEF4F5] last:border-0">
                    <td className="px-2 py-2">
                      <span className="font-bold">{r.name}</span>
                      {r.role ? <span className="text-xs text-muted"> · {r.role}</span> : null}
                    </td>
                    <td className="px-2 py-2 text-soft">{r.flow}</td>
                    <td className="px-2 py-2">{r.counted}</td>
                    {r.skipped !== null ? <td className="px-2 py-2">{r.skipped}</td> : null}
                    <td className="px-2 py-2 font-bold">{dur(r.avg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {frtRows.length === 0 ? <p className="m-0 py-3 text-sm text-muted">{t("mine.frtEmpty")}</p> : null}
          </div>
          <span className="text-xs text-muted">
            <strong>{t("mine.ruleTitle")}</strong> {t("mine.rule")}
          </span>
        </Card>
      ) : null}

      {see.tax ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">
              {t("perf.queueTitle")} <span className="text-sm font-semibold text-muted">· {waiting}</span>
            </h2>
            <span className="text-[13px] text-muted">
              {t("perf.queueSub")}
              {waiting > queue.length ? ` ${t("perf.queueMore", { n: queue.length })}` : ""}
            </span>
          </div>
          {queue.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-2 py-2 font-bold">{t("perf.qCase")}</th>
                    <th className="px-2 py-2 font-bold">{t("perf.qClosed")}</th>
                    <th className="px-2 py-2 font-bold">{t("history.thClass")}</th>
                    <th className="px-2 py-2 font-bold">{t("perf.qTax")}</th>
                    <th className="px-2 py-2 font-bold" />
                  </tr>
                </thead>
                <tbody>
                  {queue.map((q) => (
                    <tr key={q.id} className="border-b border-[#EEF4F5]">
                      <td className="px-2 py-2">
                        <Link href={`/complaints/${q.code}`} className="font-bold text-brand-dark hover:underline">
                          {q.code}
                        </Link>
                        <span className="block text-xs text-muted">
                          {q.summary} · {q.branch}
                        </span>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">{fmtDate(q.at, locale)}</td>
                      <td className="px-2 py-2">{q.k.classification}</td>
                      <td className="px-2 py-2">{[q.unit, q.dom, q.cat].filter(Boolean).join(" › ") || "—"}</td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        <Link href={`/complaints/${q.code}`} className={btnCls("ghost", "sm")}>
                          {t("perf.openCase")}
                        </Link>{" "}
                        {edit.tax ? (
                          <>
                            <CompleteCase
                              code={q.code!}
                              edit={{ value: completionInput(q.k, q), people: responders.map((p) => ({ ...p, hint: p.hint ?? undefined })), contactedById: q.contactedById ?? "" }}
                              initial={{ source: q.source, severity: q.severity, priority: q.priority, treatmentDate: q.treatmentDate ?? "", chronologyText: "", solutionText: "", compTotal: q.compTotal }}
                              nodes={taxNodes}
                              units={taxUnits}
                              doctors={doctors}
                              aiOn={aiEnabled()}
                            />{" "}
                            <VerifyButton complaintId={q.id} />
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="m-0 text-sm text-muted">{t("perf.queueEmpty")}</p>
          )}
        </Card>
      ) : null}
    </>
  );
}
