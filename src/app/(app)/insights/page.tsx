import Link from "next/link";
import { and, asc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { Donut, GroupedBars, PALETTE, ShareBar } from "@/components/charts";
import { HeaderTools } from "@/components/header-tools";
import { Card, Kpi, PageHeader, Pill, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { SPECIALISTS, rupiah } from "@/lib/domain";
import { monthKey, monthLabel, monthRange, pickMonth, recentMonths, shiftMonth } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { can } from "@/lib/rbac";
import { SURVEY_TAGS, isAppreciation, isInput, nps } from "@/lib/survey";
import { fetchHistory, type HistoryFilter } from "@/server/history";
import { compensationRows } from "@/server/insights";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";

const selectCls = "h-11 max-w-52 rounded-full border border-line-strong bg-white px-4 text-sm";
const COMP_TONE = { pending: "warn", approved: "mild", rejected: "breach", done: "ok" } as const;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("insights");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const month = pickMonth(sp.month);
  const perms = user.role.permissions;
  const { completions, taxonomyNodes, taxonomyUnits, surveyResponses, sopViolations, branches } = schema;
  const branchList = await branchesForUser(user);
  const branchId = branchList.some((b) => b.id === sp.branch) ? sp.branch : undefined;
  const ids = branchId ? [branchId] : branchList.map((b) => b.id);
  const first = shiftMonth(month, -5);
  const [, monthEnd] = monthRange(month);
  const lastDay = new Date(monthEnd.getTime() - 86_400_000);
  const f: HistoryFilter = {
    doctor: sp.doctor || undefined,
    spec: sp.spec || undefined,
    domain: sp.domain || undefined,
    unit: sp.unit || undefined,
    branch: branchId,
    period: "custom",
    from: `${first}-01`,
    to: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(lastDay),
  };
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(first, i));
  const [all6, doctors, domains, units, survey6, sop, comps] = await Promise.all([
    fetchHistory(user, f, 20_000),
    db
      .selectDistinct({ name: completions.doctorName })
      .from(completions)
      .where(and(isNotNull(completions.doctorName), sql`${completions.doctorName} <> ''`))
      .orderBy(asc(completions.doctorName)),
    db.select().from(taxonomyNodes).where(eq(taxonomyNodes.level, 1)).orderBy(asc(taxonomyNodes.position)),
    db.select().from(taxonomyUnits).orderBy(asc(taxonomyUnits.position)),
    ids.length
      ? db
          .select({ month: surveyResponses.month, specialist: surveyResponses.specialist, doctor: surveyResponses.doctorName, recommend: surveyResponses.recommend, awareness: surveyResponses.awareness, tag: surveyResponses.tag, comment: surveyResponses.comment, at: surveyResponses.submittedAt })
          .from(surveyResponses)
          .where(and(inArray(surveyResponses.branchId, ids), gte(surveyResponses.month, first), lte(surveyResponses.month, month)))
      : [],
    ids.length
      ? db
          .select({ month: sopViolations.month, doctor: sopViolations.doctorName, kind: sopViolations.kind, amount: sopViolations.amount, branch: branches.name })
          .from(sopViolations)
          .innerJoin(branches, eq(branches.id, sopViolations.branchId))
          .where(and(inArray(sopViolations.branchId, ids), gte(sopViolations.month, `${month.slice(0, 4)}-01`), lte(sopViolations.month, month)))
      : [],
    compensationRows(user, month, ids),
  ]);
  const rows = all6.filter((r) => monthKey(r.createdAt) === month);
  const now = new Date();
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  const solDecided = rows.filter((r) => r.solutionSentAt || r.solutionDueAt < now);
  const solOk = solDecided.filter((r) => r.solutionSentAt && r.solutionSentAt <= r.solutionDueAt).length;
  const doneDecided = rows.filter((r) => r.closedAt || r.resolveDueAt < now);
  const doneOk = doneDecided.filter((r) => r.closedAt && r.closedAt <= r.resolveDueAt).length;
  const scored = rows.filter((r) => r.score !== null);
  const prevN = all6.filter((r) => monthKey(r.createdAt) === shiftMonth(month, -1)).length;
  const kpis = [
    { label: t("insights.k1"), value: rows.length, note: prevN ? t("insights.vsPrev", { p: `${rows.length >= prevN ? "+" : ""}${Math.round(((rows.length - prevN) / prevN) * 100)}%` }) : "" },
    { label: t("insights.k2"), value: pct(solOk, solDecided.length) === null ? "—" : `${pct(solOk, solDecided.length)}%`, note: t("insights.goal", { n: 95 }) },
    { label: t("insights.k3"), value: pct(doneOk, doneDecided.length) === null ? "—" : `${pct(doneOk, doneDecided.length)}%`, note: t("insights.goal", { n: 90 }) },
    { label: t("insights.k4"), value: scored.length ? Math.round(scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length) : "—", note: t("insights.of100") },
  ];

  // PSI per specialist: 100% − complaints as a share of surveyed patients.
  const surveyM = survey6.filter((s) => s.month === month && (!f.doctor || s.doctor?.toLowerCase() === f.doctor.toLowerCase()));
  const dec2 = (n: number) => (locale === "id" ? n.toFixed(2).replace(".", ",") : n.toFixed(2));
  const psi = SPECIALISTS.filter((s) => !f.spec || s === f.spec)
    .map((s) => {
      const sample = surveyM.filter((x) => x.specialist === s).length;
      const compl = rows.filter((r) => r.specialist === s).length;
      return { s, sample, compl, rate: sample ? (compl / sample) * 100 : null };
    })
    .filter((x) => x.sample || x.compl);

  // Treatment result complaints per month (top 5 treatments over the six months).
  const treatCount = new Map<string, number>();
  for (const r of all6) if (r.treatmentLabel) treatCount.set(r.treatmentLabel, (treatCount.get(r.treatmentLabel) ?? 0) + 1);
  const topTreat = [...treatCount].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  const SHADES = ["#C8D4F2", "#9FB4E6", "#7189D3", "#4A67C0", "#2D4BA0", "#1F3A8A"];

  // Recurring issues: taxonomy category of closed cases; recurring = consecutive months up to this one.
  const issueKey = (r: (typeof all6)[number]) => (r.categoryLabel ? `${r.domainLabel ?? ""} › ${r.categoryLabel}` : null);
  const issueMap = new Map<string, typeof all6>();
  for (const r of all6) {
    const k = issueKey(r);
    if (k) issueMap.set(k, [...(issueMap.get(k) ?? []), r]);
  }
  const issues = [...issueMap]
    .map(([k, list]) => {
      const inMonth = list.filter((r) => monthKey(r.createdAt) === month);
      let streak = 0;
      for (let m = month; months.includes(m) && list.some((r) => monthKey(r.createdAt) === m); m = shiftMonth(m, -1)) streak++;
      const causes = new Map<string, number>();
      for (const r of list) if (r.rootCauseCategory) causes.set(r.rootCauseCategory, (causes.get(r.rootCauseCategory) ?? 0) + 1);
      const topCause = [...causes].sort((a, b) => b[1] - a[1])[0]?.[0];
      const latest = [...list].reverse().find((r) => r.rootCause)?.rootCause ?? "";
      return { k, n: inMonth.length, streak, topCause, latest, open: inMonth.filter((r) => r.status !== "closed").length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);

  // Survey: appreciation and input tags, source of awareness, NPS per month.
  const aprCount = SURVEY_TAGS.filter(isAppreciation).map((k, i) => ({ label: t(`survey.tags.${k}`), value: surveyM.filter((s) => s.tag === k).length, color: PALETTE[i] }));
  const mskCount = SURVEY_TAGS.filter(isInput).map((k, i) => ({ label: t(`survey.tags.${k}`), value: surveyM.filter((s) => s.tag === k).length, color: PALETTE[(i + 3) % PALETTE.length] }));
  const quotes = surveyM
    .filter((s) => s.comment && (isAppreciation(s.tag) || isInput(s.tag)))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 5);
  const aw = new Map<string, number>();
  for (const s of surveyM) if (s.awareness) aw.set(s.awareness, (aw.get(s.awareness) ?? 0) + 1);
  const awareness = [...aw].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value], i) => ({ label, value, color: PALETTE[i % PALETTE.length] }));
  const npsRows = months.map((m) => {
    const v = survey6.filter((s) => s.month === m && s.recommend !== null).map((s) => s.recommend as number);
    return { m, n: v.length, nps: nps(v) };
  });

  // Pricing SOP.
  const sopM = sop.filter((s) => s.month === month);
  const yearCount = new Map<string, number>();
  for (const s of sop) yearCount.set(s.doctor, (yearCount.get(s.doctor) ?? 0) + 1);
  const top = (key: (s: (typeof sopM)[number]) => string) => {
    const m = new Map<string, number>();
    for (const s of sopM) m.set(key(s), (m.get(key(s)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 5);
  };
  const filtered = Boolean(f.doctor || f.spec || f.domain || f.unit || branchId);
  const canExport = can(perms, "insights", "X");

  return (
    <>
      <PageHeader title={t("insights.title")} sub={t("insights.sub")}>
        <HeaderTools />
      </PageHeader>

      <Card className="flex flex-col gap-2">
        <AutoForm action="/insights" className="flex flex-wrap items-center gap-2.5">
          <select name="month" defaultValue={month} aria-label={t("survey.fMonth")} className={selectCls}>
            {recentMonths(12).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, locale)}
              </option>
            ))}
          </select>
          <select name="branch" defaultValue={branchId ?? ""} aria-label={t("common.branch")} className={selectCls}>
            <option value="">{t("dash.allBranches")}</option>
            {branchList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select name="doctor" defaultValue={f.doctor ?? ""} aria-label={t("history.fDoctor")} className={selectCls}>
            <option value="">{t("history.allDoctors")}</option>
            {doctors.map((d) => (
              <option key={d.name} value={d.name ?? ""}>
                {d.name}
              </option>
            ))}
          </select>
          <select name="spec" defaultValue={f.spec ?? ""} aria-label={t("history.fSpec")} className={selectCls}>
            <option value="">{t("history.allSpecs")}</option>
            {SPECIALISTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select name="domain" defaultValue={f.domain ?? ""} aria-label={t("history.fDomain")} className={selectCls}>
            <option value="">{t("history.allDomains")}</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <select name="unit" defaultValue={f.unit ?? ""} aria-label={t("history.fUnit")} className={selectCls}>
            <option value="">{t("history.allUnits")}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          {filtered ? (
            <Link href={`/insights?month=${month}`} className={btnCls("ghost", "sm")}>
              {t("history.reset")}
            </Link>
          ) : null}
        </AutoForm>
        <span className="text-xs text-muted">{t("insights.syncNote")}</span>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="flex flex-col gap-1">
            <Kpi value={k.value} label={k.label} />
            {k.note ? <span className="px-1 text-xs text-muted">{k.note}</span> : null}
          </div>
        ))}
      </div>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-extrabold">{t("insights.issues")}</h2>
          <span className="text-[13px] text-muted">{t("insights.issuesHint")}</span>
        </div>
        {issues.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-2 py-2 font-bold">{t("insights.cIssue")}</th>
                  <th className="w-44 px-2 py-2 font-bold">{t("insights.cCases")}</th>
                  <th className="px-2 py-2 font-bold">{t("insights.cRec")}</th>
                  <th className="px-2 py-2 font-bold">Root cause</th>
                  <th className="px-2 py-2 font-bold">{t("insights.cFix")}</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((x) => {
                  const p = rows.length ? Math.round((x.n / rows.length) * 100) : 0;
                  return (
                    <tr key={x.k} className="border-b border-[#EEF4F5] align-top">
                      <td className="px-2 py-2 font-bold">{x.k}</td>
                      <td className="px-2 py-2">
                        <span className="font-extrabold">{x.n}</span> <span className="text-xs text-muted">· {p}%</span>
                        <ShareBar pct={p} className="mt-1" />
                      </td>
                      <td className="px-2 py-2">
                        <Pill tone={x.streak >= 3 ? "special" : x.streak === 2 ? "warn" : "neutral"}>{x.streak > 1 ? t("insights.recM", { n: x.streak }) : t("insights.recNew")}</Pill>
                      </td>
                      <td className="px-2 py-2">{x.topCause ? t(`enums.rootCause.${x.topCause}`) : "—"}</td>
                      <td className="max-w-80 px-2 py-2 text-soft">{x.latest ? x.latest.slice(0, 180) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="m-0 text-sm text-muted">{t("insights.noIssues")}</p>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("insights.psiTitle")}</h2>
            <span className="text-[13px] text-muted">{t("insights.psiHint")}</span>
          </div>
          {psi.length ? (
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-2 py-2 font-bold">{t("history.thSpec")}</th>
                  <th className="px-2 py-2 text-center font-bold">{t("insights.cSample")}</th>
                  <th className="px-2 py-2 text-center font-bold">{t("insights.cCompl")}</th>
                  <th className="px-2 py-2 text-center font-bold">% {t("insights.cCompl")}</th>
                  <th className="px-2 py-2 text-center font-bold">PSI</th>
                </tr>
              </thead>
              <tbody>
                {psi.map((x) => (
                  <tr key={x.s} className="border-b border-[#EEF4F5]">
                    <td className="px-2 py-2 font-bold">{x.s}</td>
                    <td className="px-2 py-2 text-center">{x.sample}</td>
                    <td className="px-2 py-2 text-center">{x.compl}</td>
                    <td className="px-2 py-2 text-center">{x.rate === null ? "—" : `${dec2(x.rate)}%`}</td>
                    <td className={cn("px-2 py-2 text-center font-extrabold", x.rate !== null && x.rate > 2 && "text-special")}>{x.rate === null ? "—" : `${dec2(Math.max(0, 100 - x.rate))}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
          )}
        </Card>
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("insights.trTitle")}</h2>
          {topTreat.length ? (
            <GroupedBars
              groups={topTreat.map((label) => ({ label, values: months.map((m) => all6.filter((r) => r.treatmentLabel === label && monthKey(r.createdAt) === m).length) }))}
              series={months.map((m, i) => ({ label: monthLabel(m, locale, true), color: SHADES[i] }))}
            />
          ) : (
            <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="flex flex-col gap-3 xl:col-span-2">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("insights.fbTitle")}</h2>
            <span className="text-[13px] text-muted">{t("insights.fbHint")}</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className="text-sm font-extrabold text-ok">{t("insights.apr")}</span>
              <Donut parts={aprCount} size={110} empty={t("common.empty")} />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-extrabold text-hard">{t("insights.msk")}</span>
              <Donut parts={mskCount} size={110} empty={t("common.empty")} />
            </div>
          </div>
          {quotes.length ? (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{t("insights.quotes")}</span>
              {quotes.map((q, i) => (
                <p key={i} className="m-0 text-[13px]">
                  <Pill tone={isAppreciation(q.tag) ? "ok" : "hard"} className="mr-2">
                    {t(`survey.tags.${q.tag}`)}
                  </Pill>
                  “{q.comment}”
                </p>
              ))}
            </div>
          ) : null}
        </Card>
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">Source of Awareness</h2>
            <span className="text-[13px] text-muted">{t("insights.srcHint")}</span>
          </div>
          <Donut parts={awareness} size={110} empty={t("common.empty")} />
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            <span className="text-sm font-extrabold">NPS</span>
            <span className="text-xs text-muted">{t("insights.npsHint")}</span>
            {npsRows.map((r) => (
              <span key={r.m} className="flex items-center gap-2 text-[13px]">
                <span className="w-16">{monthLabel(r.m, locale, true)}</span>
                <span className={cn("w-10 font-extrabold", r.nps !== null && r.nps < 0 && "text-special")}>{r.nps ?? "—"}</span>
                <span className="text-xs text-muted">n={r.n}</span>
              </span>
            ))}
          </div>
        </Card>
      </div>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("insights.sopTitle")}</h2>
            <span className="text-[13px] text-muted">{t("insights.sopHint")}</span>
          </div>
          {can(perms, "perf", "V") ? (
            <Link href="/performance" className={btnCls("ghost", "sm")}>
              {t("insights.sopInput")}
            </Link>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Kpi value={sopM.length} label={t("insights.sk1")} />
          <Kpi value={rupiah(sopM.reduce((a, s) => a + s.amount, 0))} label={t("insights.sk2")} />
          <Kpi value={[...new Set(sopM.map((s) => s.doctor))].filter((d) => (yearCount.get(d) ?? 0) >= 2).length} label={t("insights.sk3")} tone="danger" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {[
            [t("insights.topDoc"), top((s) => s.doctor)],
            [t("insights.topBr"), top((s) => s.branch)],
          ].map(([title, list]) => (
            <div key={title as string} className="flex flex-col gap-1.5">
              <span className="text-sm font-extrabold">{title as string}</span>
              {(list as [string, number][]).length ? (
                (list as [string, number][]).map(([name, n]) => (
                  <span key={name} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {(yearCount.get(name) ?? 0) >= 2 && title === t("insights.topDoc") ? <Pill tone="breach">{t("insights.repeatW")}</Pill> : null}
                    <span className="font-extrabold">{n}</span>
                  </span>
                ))
              ) : (
                <span className="text-sm text-muted">{t("common.empty")}</span>
              )}
            </div>
          ))}
        </div>
        {sopM.length ? (
          <span className="text-xs text-muted">
            {SOP_KINDS.map((k, i) => `${t(`perf.sKinds.${k}`)}: ${sopM.filter((s) => s.kind === i).length}`).join(" · ")}
          </span>
        ) : null}
      </Card>

      {(["refund", "voucher"] as const).map((type) => {
        const list = comps.filter((c) => c.type === type);
        return (
          <Card key={type} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="m-0 text-base font-extrabold">{t(type === "refund" ? "insights.rfTitle" : "insights.vcTitle")}</h2>
                <span className="text-[13px] text-muted">{t(type === "refund" ? "insights.rfHint" : "insights.vcHint")}</span>
              </div>
              {canExport ? (
                <a href={`/api/export/insights?month=${month}&type=${type}${branchId ? `&branch=${branchId}` : ""}`} className={btnCls("outline", "sm")}>
                  Export .xlsx
                </a>
              ) : null}
            </div>
            {list.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      {["cId", "cDate", "cPatient", "cBranch", type === "refund" ? "cAmt" : "cVoucher", type === "refund" ? "cAppr" : "cValid", "cHandler", "cStatus"].map((k) => (
                        <th key={k} className="px-2 py-2 font-bold">
                          {t(`insights.${k}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((c) => (
                      <tr key={c.id} className="border-b border-[#EEF4F5]">
                        <td className="px-2 py-2 font-bold">
                          <Link href={`/complaints/${c.code}`} className="text-brand-dark hover:underline">
                            {c.code}
                          </Link>
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">{fmtDate(c.createdAt, locale)}</td>
                        <td className="px-2 py-2">{c.patient}</td>
                        <td className="px-2 py-2">{c.branch}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{type === "refund" ? rupiah(c.total) : `${c.voucherType ? t(`comp.voucher.${c.voucherType}`) : ""} · ${rupiah(c.total)}`}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{type === "refund" ? t(`comp.appr.${c.approver}`) : c.validUntil ? fmtDate(c.validUntil, locale) : "—"}</td>
                        <td className="px-2 py-2">{c.handler ?? "—"}</td>
                        <td className="px-2 py-2">
                          <Pill tone={COMP_TONE[c.status]}>{t(`comp.status.${c.status}`)}</Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
            )}
          </Card>
        );
      })}
    </>
  );
}
