import Link from "next/link";
import { and, asc, avg, count, desc, eq, gte, inArray, isNull, lt, lte, sql, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { Avatar, Card, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { jakartaDay, rupiah } from "@/lib/domain";
import { DAY_RE, dayStart, monthKey, monthLabel, shiftMonth } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { can } from "@/lib/rbac";
import { requirePermission } from "@/server/session";
import { DailyReport, NoteInput, SampleTable, SopForm, SopDelete, VerifyButton } from "./perf-client";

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

  const { users, completions, complaints, branches, patients, surveySamples, perfNotes, taxonomyNodes, taxonomyUnits, sopViolations } = schema;
  const team = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.team, "patrel"), eq(users.active, true))).orderBy(asc(users.name));
  const teamIds = team.map((u) => u.id);
  const creator = alias(users, "creator");
  const dom = alias(taxonomyNodes, "dom");
  const cat = alias(taxonomyNodes, "cat");
  const yearStart = `${month.slice(0, 4)}-01`;
  const [stats, samples, notes, rangeSamples, daySamples, cases, queue, sop, doctors, branchList] = await Promise.all([
    teamIds.length
      ? db
          .select({
            id: completions.completedById,
            n: count(),
            comp: avg(completions.scoreCompleteness),
            sol: avg(completions.scoreSolution),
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
          .select({ id: surveySamples.userId, filled: sum(surveySamples.filled), sent: sum(surveySamples.sent) })
          .from(surveySamples)
          .where(and(inArray(surveySamples.userId, teamIds), gte(surveySamples.day, fromDay), lte(surveySamples.day, today)))
          .groupBy(surveySamples.userId)
      : [],
    db.select().from(perfNotes).where(eq(perfNotes.month, month)),
    teamIds.length
      ? db
          .select({ id: surveySamples.userId, filled: sum(surveySamples.filled), sent: sum(surveySamples.sent) })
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
      .select({ id: complaints.id, code: complaints.code, summary: complaints.summary, branch: branches.name, unit: taxonomyUnits.name, dom: dom.label, cat: cat.label, at: completions.completedAt })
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
    db
      .selectDistinct({ name: completions.doctorName })
      .from(completions)
      .where(sql`${completions.doctorName} is not null and ${completions.doctorName} <> ''`)
      .orderBy(asc(completions.doctorName)),
    db.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.active, true)).orderBy(asc(branches.name)),
  ]);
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
      survey: smp && Number(smp.sent) ? `${fmtN(Number(smp.filled))} / ${fmtN(Number(smp.sent))}` : "—",
      comp: n(s?.comp),
      sol: n(s?.sol),
      done: n(s?.done),
      fb: n(s?.fb),
      total: n(s?.total),
      note: notes.find((x) => x.userId === m.id)?.note ?? "",
    };
  });
  const perHref = (p: string) => `/performance?${new URLSearchParams({ per: p, from: rFrom, to: rTo })}`;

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
                {["cName", "cCases", "cSurvey", "cComp", "cSol", "cDone", "cFb", "cScore", "cNote"].map((k) => (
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
                  <td className="px-2 py-2 text-center">{r0(r.comp)}</td>
                  <td className="px-2 py-2 text-center">{r0(r.sol)}</td>
                  <td className="px-2 py-2 text-center">{r0(r.done)}</td>
                  <td className="px-2 py-2 text-center">{r0(r.fb)}</td>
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
            samples={team.map((m) => {
              const s = rangeSamples.find((x) => x.id === m.id);
              return { name: m.name, filled: Number(s?.filled ?? 0), sent: Number(s?.sent ?? 0) };
            })}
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
            rows={team.map((m) => {
              const s = daySamples.find((x) => x.userId === m.id);
              return { userId: m.id, name: m.name, filled: s?.filled ?? 0, sent: s?.sent ?? 0 };
            })}
          />
        </Card>
      </div>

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
                        {t("perf.change")}
                      </Link>{" "}
                      {canEdit ? <VerifyButton complaintId={q.id} /> : null}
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

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-extrabold">{t("perf.sopTitle")}</h2>
          <span className="text-[13px] text-muted">{t("perf.sopHint")}</span>
        </div>
        {canEdit ? <SopForm month={month} branches={branchList} doctors={doctors.map((d) => d.name ?? "").filter(Boolean)} /> : null}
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
                      <td className="px-2 py-2 text-right">{canEdit ? <SopDelete id={s.id} /> : null}</td>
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
