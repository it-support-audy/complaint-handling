import Link from "next/link";
import { and, asc, avg, count, desc, eq, gte, inArray, isNull, lt, lte, sql, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { Avatar, Card, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, fmtDuration } from "@/i18n/shared";
import { jakartaDay, rupiah } from "@/lib/domain";
import { DAY_RE, dayStart, monthKey, monthLabel, shiftMonth } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { can } from "@/lib/rbac";
import { avg as avgMs, frtStats } from "@/server/frt";
import { requirePermission } from "@/server/session";
import { DailyReport, EditVerification, NoteInput, SampleTable, SopDelete, VerifyButton } from "./perf-client";

const PERIODS = ["day", "month", "quarter"] as const;

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("perf");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const canEdit = can(user.role.permissions, "perf", "E");
  const per = PERIODS.find((p) => p === sp.per) ?? "month";
  const today = jakartaDay();
  const month = monthKey();
  const qStart = shiftMonth(month, -((Number(month.slice(5)) - 1) % 3));
  const fromDay = per === "day" ? today : `${per === "month" ? month : qStart}-01`;
  const from = dayStart(fromDay);
  const to = new Date(dayStart(today).getTime() + 86_400_000);
  const rFrom = sp.from && DAY_RE.test(sp.from) ? sp.from : today;
  const rTo = sp.to && DAY_RE.test(sp.to) && sp.to >= rFrom ? sp.to : rFrom;
  // "Dikirim" accumulates the daily samples from the 1st of the month up to the report's last day.
  const accFrom = `${rTo.slice(0, 7)}-01`;
  const rangeEnd = new Date(dayStart(rTo).getTime() + 86_400_000);
  const frtView = sp.frt === "person" ? "person" : "role";

  const { users, completions, complaints, branches, patients, surveySamples, surveyResponses, perfNotes, taxonomyNodes, taxonomyUnits, sopViolations, stageLog } = schema;
  const team = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.team, "patrel"), eq(users.active, true))).orderBy(asc(users.name));
  const teamIds = team.map((u) => u.id);
  const creator = alias(users, "creator");
  const dom = alias(taxonomyNodes, "dom");
  const cat = alias(taxonomyNodes, "cat");
  const yearStart = `${month.slice(0, 4)}-01`;
  const [stats, samples, notes, rangeSamples, daySamples, cases, queue, sop, accSamples, surveyCount, frtCases] = await Promise.all([
    teamIds.length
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
          .where(and(inArray(completions.completedById, teamIds), gte(completions.completedAt, from), lt(completions.completedAt, to)))
          .groupBy(completions.completedById)
      : [],
    teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, fromDay), lte(surveySamples.day, today)))
          .groupBy(surveySamples.userId)
      : [],
    db.select().from(perfNotes).where(eq(perfNotes.month, month)),
    teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, rFrom), lte(surveySamples.day, rTo)))
          .groupBy(surveySamples.userId)
      : [],
    db.select().from(surveySamples).where(eq(surveySamples.day, rTo)),
    db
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
      .where(and(gte(complaints.createdAt, dayStart(rFrom)), lt(complaints.createdAt, new Date(dayStart(rTo).getTime() + 86_400_000))))
      .orderBy(asc(complaints.createdAt))
      .limit(200),
    db
      .select({
        id: complaints.id,
        code: complaints.code,
        summary: complaints.summary,
        branch: branches.name,
        unit: taxonomyUnits.name,
        dom: dom.label,
        cat: cat.label,
        at: completions.completedAt,
        unitId: completions.unitId,
        domainId: completions.domainId,
        categoryId: completions.categoryId,
        treatmentId: completions.treatmentId,
        subTreatmentId: completions.subTreatmentId,
        // Who responded to the patient (stage "Direspons").
        contactedById: sql<string | null>`(select ${stageLog.contactedById} from ${stageLog} where ${stageLog.complaintId} = ${complaints.id} and ${stageLog.stage} = 1 order by ${stageLog.createdAt} limit 1)`,
      })
      .from(completions)
      .innerJoin(complaints, eq(complaints.id, completions.complaintId))
      .innerJoin(branches, eq(branches.id, complaints.branchId))
      .leftJoin(taxonomyUnits, eq(taxonomyUnits.id, completions.unitId))
      .leftJoin(dom, eq(dom.id, completions.domainId))
      .leftJoin(cat, eq(cat.id, completions.categoryId))
      .where(isNull(completions.verifiedAt))
      .orderBy(desc(completions.completedAt))
      .limit(30),
    db
      .select({ id: sopViolations.id, month: sopViolations.month, doctor: sopViolations.doctorName, kind: sopViolations.kind, amount: sopViolations.amount, branch: branches.name })
      .from(sopViolations)
      .innerJoin(branches, eq(branches.id, sopViolations.branchId))
      .where(gte(sopViolations.month, shiftMonth(month, -11)))
      .orderBy(desc(sopViolations.month), desc(sopViolations.createdAt)),
    teamIds.length
      ? db
          .select({ id: surveySamples.userId, sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, accFrom), lte(surveySamples.day, rTo)))
          .groupBy(surveySamples.userId)
      : [],
    // Patients who actually filled the survey link (Hasil survei), within the report's dates.
    db
      .select({ n: count() })
      .from(surveyResponses)
      .where(and(gte(surveyResponses.submittedAt, dayStart(rFrom)), lt(surveyResponses.submittedAt, rangeEnd)))
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ id: complaints.id })
      .from(complaints)
      .where(gte(complaints.createdAt, new Date(dayStart(today).getTime() - 30 * 86_400_000)))
      .limit(3000),
  ]);
  const [frt, taxNodes, taxUnits, responders] = await Promise.all([
    frtStats(frtCases.map((c) => c.id)),
    canEdit && queue.length
      ? db
          .select({ id: taxonomyNodes.id, parentId: taxonomyNodes.parentId, level: taxonomyNodes.level, label: taxonomyNodes.label, position: taxonomyNodes.position, active: taxonomyNodes.active })
          .from(taxonomyNodes)
      : [],
    canEdit && queue.length ? db.select({ id: taxonomyUnits.id, name: taxonomyUnits.name }).from(taxonomyUnits).orderBy(asc(taxonomyUnits.position)) : [],
    canEdit && queue.length
      ? db
          .select({ id: users.id, name: users.name, hint: schema.roles.name })
          .from(users)
          .innerJoin(schema.roles, eq(schema.roles.id, users.roleId))
          .where(and(eq(users.active, true), sql`${users.team} <> 'management'`))
          .orderBy(asc(users.name))
      : [],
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
  const yearCount = new Map<string, number>();
  for (const s of sop.filter((x) => x.month >= yearStart)) yearCount.set(s.doctor.toLowerCase(), (yearCount.get(s.doctor.toLowerCase()) ?? 0) + 1);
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
  const perHref = (p: string) => `/performance?${new URLSearchParams({ per: p, from: rFrom, to: rTo, frt: frtView })}`;
  const frtHref = (v: string) => `/performance?${new URLSearchParams({ per, from: rFrom, to: rTo, frt: v })}#frt`;

  return (
    <>
      <PageHeader title="Patrel's Performance" sub={t("perf.sub")}>
        <HeaderTools />
      </PageHeader>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("perf.teamTitle")}</h2>
            <span className="text-[13px] text-muted">{t("perf.teamHint")}</span>
          </div>
          <div className="flex gap-1 rounded-full bg-chip p-1">
            {PERIODS.map((p) => (
              <Link key={p} href={perHref(p)} className={cn("rounded-full px-3.5 py-1.5 text-[13px] font-bold", per === p ? "bg-brand text-white" : "text-soft")}>
                {t(`perf.per.${p}`)}
              </Link>
            ))}
          </div>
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
                  <td className="min-w-56 px-2 py-2">{canEdit ? <NoteInput userId={r.id} month={month} value={r.note} /> : r.note || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length ? <p className="m-0 text-sm text-muted">{t("perf.noTeam")}</p> : null}
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("perf.dailyTitle")}</h2>
            <span className="text-[13px] text-muted">{t("perf.dailyHint")}</span>
          </div>
          <DailyReport
            from={rFrom}
            to={rTo}
            per={per}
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
            canEdit={canEdit}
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

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-extrabold">{t("perf.queueTitle")}</h2>
          <span className="text-[13px] text-muted">{t("perf.queueSub")}</span>
        </div>
        {queue.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-2 py-2 font-bold">{t("perf.qCase")}</th>
                  <th className="px-2 py-2 font-bold">{t("perf.qClosed")}</th>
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
                    <td className="px-2 py-2">{[q.unit, q.dom, q.cat].filter(Boolean).join(" › ") || "—"}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <Link href={`/complaints/${q.code}`} className={btnCls("ghost", "sm")}>
                        {t("perf.openCase")}
                      </Link>{" "}
                      {canEdit ? (
                        <>
                          <EditVerification
                            complaintId={q.id}
                            value={{
                              unitId: q.unitId ?? "",
                              domainId: q.domainId ?? "",
                              categoryId: q.categoryId ?? "",
                              treatmentId: q.treatmentId ?? "",
                              subTreatmentId: q.subTreatmentId ?? "",
                              contactedById: q.contactedById ?? "",
                            }}
                            nodes={taxNodes}
                            units={taxUnits}
                            people={responders}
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

      <Card id="sop" className="scroll-mt-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-extrabold">{t("perf.sopTitle")}</h2>
          <span className="text-[13px] text-muted">{t("perf.sopHint")}</span>
        </div>
        {sop.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  {["sMonth", "sBranch", "sDoctor", "sType", "sAmount", "sWarn"].map((k) => (
                    <th key={k} className="px-2 py-2 font-bold">
                      {t(`perf.${k}`)}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {sop.map((s) => {
                  const c = yearCount.get(s.doctor.toLowerCase()) ?? 0;
                  return (
                    <tr key={s.id} className="border-b border-[#EEF4F5]">
                      <td className="px-2 py-2 whitespace-nowrap">{monthLabel(s.month, locale)}</td>
                      <td className="px-2 py-2">{s.branch}</td>
                      <td className="px-2 py-2 font-semibold">{s.doctor}</td>
                      <td className="px-2 py-2">{t(`perf.sKinds.${SOP_KINDS[s.kind] ?? "other"}`)}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{rupiah(s.amount)}</td>
                      <td className="px-2 py-2">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", c >= 2 ? "bg-special text-white" : "bg-chip text-soft")}>
                          {c >= 2 ? t("perf.repeat", { n: c }) : t("perf.first")}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">{canEdit && user.team === "patrel" ? <SopDelete id={s.id} /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
        )}
      </Card>
    </>
  );
}
