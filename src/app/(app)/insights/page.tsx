import Link from "next/link";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { ReportFilters } from "@/components/report-filters";
import { Donut, GroupedBars, PALETTE, ShareBar } from "@/components/charts";
import { HeaderTools } from "@/components/header-tools";
import { Card, Kpi, PageHeader, Pill, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { SPECIALISTS, rupiah, specialistOf } from "@/lib/domain";
import { insightWindow, monthKey, monthLabel, monthRange, recentMonths, shiftMonth } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { can, hasCards, type ModuleKey } from "@/lib/rbac";
import { SURVEY_TAGS, aspectColors, isAppreciation, isInput, nps } from "@/lib/survey";
import { fetchHistory, type HistoryFilter } from "@/server/history";
import { compensationRows } from "@/server/insights";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { SopDelete, SopForm } from "../performance/perf-client";

const selectCls = "h-11 max-w-52 rounded-full border border-line-strong bg-white px-4 text-sm";
const COMP_TONE = {
  pending: "warn",
  approved: "mild",
  rejected: "breach",
  done: "ok",
} as const;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("insights");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  // Period: one month (default), last 3 months, this year, all time or a custom month range.
  const win = insightWindow(sp);
  const inWin = new Set(win.keys);
  const month = win.to;
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const { completions, taxonomyNodes, taxonomyUnits, surveyResponses, sopViolations, branches } = schema;
  const branchList = await branchesForUser(user);
  const branchId = branchList.some((b) => b.id === sp.branch) ? sp.branch : undefined;
  const ids = branchId ? [branchId] : branchList.map((b) => b.id);
  // Trends show the window (at least 6 and at most 12 months, ending with its last month).
  const trendLen = Math.min(12, Math.max(6, win.keys.length));
  const trendFirst = shiftMonth(month, -(trendLen - 1));
  const first = win.from < trendFirst ? win.from : trendFirst;
  const [, monthEnd] = monthRange(month);
  const lastDay = new Date(monthEnd.getTime() - 86_400_000);
  const doctorQ = sp.doctor || undefined;
  const f: HistoryFilter = {
    doctor: doctorQ,
    // A chosen doctor decides the specialist.
    spec: doctorQ ? specialistOf(doctorQ) || undefined : sp.spec || undefined,
    domain: sp.domain || undefined,
    category: sp.category || undefined,
    unit: sp.unit || undefined,
    branch: branchId,
    period: "custom",
    from: `${first}-01`,
    to: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(lastDay),
  };
  const months = Array.from({ length: trendLen }, (_, i) => shiftMonth(trendFirst, i));
  const [all6, doctors, domains, units, survey6, sop, comps, categories] = await Promise.all([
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
          .select({
            month: surveyResponses.month,
            specialist: surveyResponses.specialist,
            doctor: surveyResponses.doctorName,
            recommend: surveyResponses.recommend,
            awareness: surveyResponses.awareness,
            tag: surveyResponses.tag,
            aspect: surveyResponses.aspect,
            comment: surveyResponses.comment,
            at: surveyResponses.submittedAt,
          })
          .from(surveyResponses)
          .where(and(inArray(surveyResponses.branchId, ids), gte(surveyResponses.month, first), lte(surveyResponses.month, month)))
      : [],
    ids.length
      ? db
          .select({
            id: sopViolations.id,
            month: sopViolations.month,
            doctor: sopViolations.doctorName,
            kind: sopViolations.kind,
            amount: sopViolations.amount,
            branch: branches.name,
          })
          .from(sopViolations)
          .innerJoin(branches, eq(branches.id, sopViolations.branchId))
          .where(and(inArray(sopViolations.branchId, ids), gte(sopViolations.month, win.from < `${month.slice(0, 4)}-01` ? win.from : `${month.slice(0, 4)}-01`), lte(sopViolations.month, month)))
          .orderBy(desc(sopViolations.month), desc(sopViolations.createdAt))
      : [],
    see("insRefund") || see("insVoucher") ? compensationRows(user, [win.from, win.to], ids) : [],
    db.select().from(taxonomyNodes).where(eq(taxonomyNodes.level, 2)).orderBy(asc(taxonomyNodes.position)),
  ]);
  const rows = all6.filter((r) => inWin.has(monthKey(r.createdAt)));
  const now = new Date();
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  const doneDecided = rows.filter((r) => r.closedAt || r.resolveDueAt < now);
  const doneOk = doneDecided.filter((r) => r.closedAt && r.closedAt <= r.resolveDueAt).length;
  const scored = rows.filter((r) => r.score !== null);
  // "vs last month" only when one month is shown.
  const prevN = win.keys.length === 1 ? all6.filter((r) => monthKey(r.createdAt) === shiftMonth(month, -1)).length : 0;
  const kpis = [
    {
      label: t("insights.k1"),
      value: rows.length,
      note: "",
      delta: prevN ? ((rows.length - prevN) / prevN) * 100 : null,
    },
    {
      label: t("insights.k3"),
      value: pct(doneOk, doneDecided.length) === null ? "—" : `${pct(doneOk, doneDecided.length)}%`,
      note: t("insights.goal", { n: 90 }),
    },
    {
      label: t("insights.k4"),
      value: scored.length ? Math.round(scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length) : "—",
      note: t("insights.of100"),
    },
  ];

  // PSI per specialist: 100% − complaints as a share of surveyed patients.
  const surveyM = survey6.filter((s) => inWin.has(s.month) && (!f.doctor || s.doctor?.toLowerCase() === f.doctor.toLowerCase()));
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
  const topTreat = [...treatCount]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k]) => k);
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
      const inMonth = list.filter((r) => inWin.has(monthKey(r.createdAt)));
      let streak = 0;
      for (let m = month; months.includes(m) && list.some((r) => monthKey(r.createdAt) === m); m = shiftMonth(m, -1)) streak++;
      const causes = new Map<string, number>();
      for (const r of list) if (r.rootCauseCategory) causes.set(r.rootCauseCategory, (causes.get(r.rootCauseCategory) ?? 0) + 1);
      const topCause = [...causes].sort((a, b) => b[1] - a[1])[0]?.[0];
      const latest = [...list].reverse().find((r) => r.rootCause)?.rootCause ?? "";
      return {
        k,
        n: inMonth.length,
        streak,
        topCause,
        latest,
        open: inMonth.filter((r) => r.status !== "closed").length,
      };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);

  // Survey: appreciation and input tags, source of awareness, NPS per month.
  const aprCount = SURVEY_TAGS.filter(isAppreciation).map((k, i) => ({
    label: t(`survey.tags.${k}`),
    value: surveyM.filter((s) => s.tag === k).length,
    color: PALETTE[i],
  }));
  const mskCount = SURVEY_TAGS.filter(isInput).map((k, i) => ({
    label: t(`survey.tags.${k}`),
    value: surveyM.filter((s) => s.tag === k).length,
    color: PALETTE[(i + 3) % PALETTE.length],
  }));
  const quotes = surveyM
    .filter((s) => s.comment && (isAppreciation(s.tag) || isInput(s.tag)))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 5);
  const aw = new Map<string, number>();
  for (const s of surveyM) if (s.awareness) aw.set(s.awareness, (aw.get(s.awareness) ?? 0) + 1);
  const awareness = [...aw]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, value], i) => ({
      label,
      value,
      color: PALETTE[i % PALETTE.length],
    }));
  const awTotal = awareness.reduce((a, x) => a + x.value, 0);
  const npsRows = months.map((m) => {
    const v = survey6.filter((s) => s.month === m && s.recommend !== null).map((s) => s.recommend as number);
    return {
      m,
      n: v.length,
      nps: nps(v),
      pro: v.filter((x) => x >= 9).length,
      pas: v.filter((x) => x >= 7 && x <= 8).length,
      det: v.filter((x) => x <= 6).length,
    };
  });
  const npsNow = npsRows[npsRows.length - 1]?.nps ?? null;
  const aspectCount = (kind: (tag: string | null) => boolean) => {
    const m = new Map<string, number>();
    for (const s of surveyM) if (kind(s.tag) && s.aspect) m.set(s.aspect, (m.get(s.aspect) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const aprAspects = aspectCount(isAppreciation);
  const mskAspects = aspectCount(isInput);
  const winQs = { per: win.per, month: win.per === "month" ? month : "", from: win.per === "custom" ? win.from : "", to: win.per === "custom" ? win.to : "" };
  const exportQs = new URLSearchParams(
    Object.entries({
      ...winQs,
      branch: branchId ?? "",
      doctor: f.doctor ?? "",
    }).filter((e) => e[1]),
  ).toString();

  // Pricing SOP.
  const sopM = sop.filter((s) => inWin.has(s.month));
  const yearCount = new Map<string, number>();
  for (const s of sop.filter((x) => x.month >= `${month.slice(0, 4)}-01`)) yearCount.set(s.doctor, (yearCount.get(s.doctor) ?? 0) + 1);
  const top = (key: (s: (typeof sopM)[number]) => string) => {
    const m = new Map<string, number>();
    for (const s of sopM) m.set(key(s), (m.get(key(s)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 5);
  };
  const filtered = Boolean(f.doctor || f.spec || f.domain || f.category || f.unit || branchId);
  // Pricing SOP findings are entered here, only by the Patrel team.
  const canSopInput = user.team === "patrel" && can(perms, "insSop", "E");

  return (
    <>
      <PageHeader title={t("insights.title")} sub={t("insights.sub")} tools={<HeaderTools />} />
      {!hasCards(perms, "insights") ? <NoCards text={t("common.noCards")} /> : null}

      <Card className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <AutoForm action="/insights" className="contents">
            <select name="per" defaultValue={win.per} aria-label={t("history.fPeriod")} className={selectCls}>
              {(["month", "3m", "year", "all", "custom"] as const).map((p) => (
                <option key={p} value={p}>
                  {t(`insights.per.${p}`)}
                </option>
              ))}
            </select>
            {win.per === "month" ? (
              <select name="month" defaultValue={month} aria-label={t("survey.fMonth")} className={selectCls}>
                {recentMonths(24).map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m, locale)}
                  </option>
                ))}
              </select>
            ) : null}
            {win.per === "custom" ? (
              <>
                <input type="month" name="from" defaultValue={win.from} max={monthKey()} aria-label={t("history.from")} className={selectCls} />
                <input type="month" name="to" defaultValue={win.to} max={monthKey()} aria-label={t("history.to")} className={selectCls} />
              </>
            ) : null}
            {(["doctor", "spec", "category", "unit"] as const).map((k) => (f[k] ? <input key={k} type="hidden" name={k} value={f[k]} /> : null))}
            {branchId ? <input type="hidden" name="branch" value={branchId} /> : null}
          </AutoForm>
          <ReportFilters
            doctor={f.doctor ?? ""}
            spec={f.spec ?? ""}
            category={f.category ?? ""}
            unit={f.unit ?? ""}
            branch={branchId ?? ""}
            doctors={doctors.map((d) => d.name ?? "").filter(Boolean)}
            categories={categories.map((c) => ({
              value: c.id,
              label: c.label,
              hint: domains.find((d) => d.id === c.parentId)?.label,
            }))}
            units={units.map((u) => ({ value: u.id, label: u.name }))}
            branches={branchList.map((b) => ({ value: b.id, label: b.name }))}
          />
          {filtered ? (
            <Link href={`/insights?${new URLSearchParams(Object.entries(winQs).filter((x) => x[1])).toString()}`} className={btnCls("ghost", "sm")}>
              {t("history.reset")}
            </Link>
          ) : null}
        </div>
        <span className="text-xs text-muted">{t("insights.syncNote")}</span>
      </Card>

      {see("insKpi") ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {kpis.map((k) => (
            <Kpi key={k.label} value={k.value} label={k.label} note={k.note || undefined} delta={"delta" in k ? k.delta : undefined} deltaText={t("insights.vsLast")} goodWhen="down" />
          ))}
        </div>
      ) : null}

      {see("insIssues") ? (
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
      ) : null}

      {see("insPsi") || see("insTreat") ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {see("insPsi") ? (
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
          ) : null}
          {see("insTreat") ? (
            <Card className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-extrabold">{t("insights.trTitle", { n: months.length })}</h2>
              {topTreat.length ? (
                <GroupedBars
                  groups={topTreat.map((label) => ({
                    label,
                    values: months.map((m) => all6.filter((r) => r.treatmentLabel === label && monthKey(r.createdAt) === m).length),
                  }))}
                  series={months.map((m, i) => ({
                    label: monthLabel(m, locale, true),
                    color: SHADES[i],
                  }))}
                />
              ) : (
                <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
              )}
            </Card>
          ) : null}
        </div>
      ) : null}

      {see("insFeedback") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("insights.fbTitle")}</h2>
            <span className="text-[13px] text-muted">{t("insights.fbHint")}</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {(
              [
                [t("insights.apr"), aprCount, aprAspects, "text-ok"],
                [t("insights.msk"), mskCount, mskAspects, "text-hard"],
              ] as const
            ).map(([title, parts, aspects, cls]) => (
              <div key={title} className="flex flex-col gap-2">
                <span className={cn("text-sm font-extrabold", cls)}>{title}</span>
                <Donut parts={parts} size={110} empty={t("common.empty")} />
                {aspects.length ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-muted">{t("survey.aspect")}:</span>
                    {aspects.map(([a, n]) => (
                      <span key={a} className="rounded-full px-2 py-0.5 text-xs font-bold" style={aspectColors(a)}>
                        {a} · {n}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {quotes.length ? (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{t("insights.quotes")}</span>
              {quotes.map((q, i) => (
                <p key={i} className="m-0 text-[13px]">
                  <Pill tone={isAppreciation(q.tag) ? "ok" : "hard"} className="mr-2">
                    {t(`survey.tags.${q.tag}`)}
                  </Pill>
                  {q.aspect ? (
                    <span className="mr-2 rounded-full px-2 py-0.5 text-xs font-bold" style={aspectColors(q.aspect)}>
                      {q.aspect}
                    </span>
                  ) : null}
                  “{q.comment}”
                </p>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}

      {see("insSoa") || see("insNps") ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {see("insSoa") ? (
            <Card className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h2 className="m-0 text-base font-extrabold">Source of Awareness</h2>
                  <span className="text-[13px] text-muted">{t("insights.srcHint")}</span>
                </div>
                {can(perms, "insSoa", "X") ? (
                  <a href={`/api/export/insights?kind=soa&${exportQs}`} className={btnCls("outline", "sm")}>
                    ⤓ Export
                  </a>
                ) : null}
              </div>
              {awareness.length ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    {awareness.map((a) => (
                      <div key={a.label} className="grid grid-cols-[minmax(90px,170px)_1fr_auto] items-center gap-3 text-[13px]">
                        <span className="truncate" title={a.label}>
                          {a.label}
                        </span>
                        <span className="h-3 overflow-hidden rounded-full bg-[#EEF2F5]">
                          <span
                            className="block h-full rounded-full bg-[#2E4BA0]"
                            style={{
                              width: `${Math.round((a.value / awareness[0].value) * 100)}%`,
                            }}
                          />
                        </span>
                        <span className="w-10 text-right font-extrabold">{a.value}</span>
                      </div>
                    ))}
                  </div>
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr className="bg-[#1F2F66] text-xs text-white">
                        <th className="px-3 py-2 text-left font-bold">{t("insights.cSource")}</th>
                        <th className="px-3 py-2 text-right font-bold">{t("insights.cResponses")}</th>
                        <th className="px-3 py-2 text-right font-bold">%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {awareness.map((a) => (
                        <tr key={a.label} className="border-b border-[#EEF4F5]">
                          <td className="px-3 py-2">{a.label}</td>
                          <td className="px-3 py-2 text-right">{a.value}</td>
                          <td className="px-3 py-2 text-right">{Math.round((a.value / awTotal) * 100)}%</td>
                        </tr>
                      ))}
                      <tr className="bg-[#F2F6F8] font-extrabold">
                        <td className="px-3 py-2">Total</td>
                        <td className="px-3 py-2 text-right">{awTotal}</td>
                        <td className="px-3 py-2 text-right">100%</td>
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
                <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
              )}
            </Card>
          ) : null}

          {see("insNps") ? (
            <Card className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h2 className="m-0 text-base font-extrabold">NPS (Net Promoter Score)</h2>
                  <span className="text-[13px] text-muted">{t("insights.npsHint")}</span>
                </div>
                <span className={cn("text-2xl font-extrabold", npsNow !== null && npsNow < 0 ? "text-special" : "text-brand-dark")}>NPS {npsNow ?? "—"}</span>
                {can(perms, "insNps", "X") ? (
                  <a href={`/api/export/insights?kind=nps&${exportQs}`} className={btnCls("outline", "sm")}>
                    ⤓ Export
                  </a>
                ) : null}
              </div>
              <div className="flex h-44 items-end gap-3 border-b border-line px-2 pt-6" role="img" aria-label="NPS">
                {npsRows.map((r) => (
                  <div key={r.m} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                    <span className={cn("text-xs font-bold", r.nps !== null && r.nps < 0 ? "text-special" : "text-soft")}>{r.nps ?? "—"}</span>
                    <span
                      className={cn("w-full max-w-10 rounded-t-md", r.nps !== null && r.nps < 0 ? "bg-special" : "bg-brand")}
                      style={{
                        height: `${r.nps === null ? 0 : Math.max(2, Math.abs(r.nps))}%`,
                      }}
                    />
                  </div>
                ))}
              </div>
              <div className="-mt-2 flex gap-3 px-2">
                {npsRows.map((r) => (
                  <span key={r.m} className="flex-1 text-center text-xs text-muted">
                    {monthLabel(r.m, locale, true)}
                  </span>
                ))}
              </div>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[#1F2F66] text-xs text-white">
                    <th className="px-3 py-2 text-left font-bold">{t("insights.cMonth")}</th>
                    <th className="px-3 py-2 text-right font-bold">Promoter (9–10)</th>
                    <th className="px-3 py-2 text-right font-bold">Passive (7–8)</th>
                    <th className="px-3 py-2 text-right font-bold">Detractor (0–6)</th>
                    <th className="px-3 py-2 text-right font-bold">NPS</th>
                  </tr>
                </thead>
                <tbody>
                  {npsRows.map((r) => (
                    <tr key={r.m} className="border-b border-[#EEF4F5]">
                      <td className="px-3 py-2 font-bold">{monthLabel(r.m, locale, true)}</td>
                      <td className="px-3 py-2 text-right">{r.pro}</td>
                      <td className="px-3 py-2 text-right">{r.pas}</td>
                      <td className="px-3 py-2 text-right">{r.det}</td>
                      <td className={cn("px-3 py-2 text-right font-extrabold", r.nps !== null && r.nps < 0 && "text-special")}>{r.nps ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
        </div>
      ) : null}

      {see("insSop") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("insights.sopTitle")}</h2>
              <span className="text-[13px] text-muted">{t("insights.sopHint")}</span>
            </div>
            {can(perms, "insSop", "X") ? (
              <details className="relative">
                <summary className={btnCls("outline", "sm") + " list-none [&::-webkit-details-marker]:hidden"}>{t("insights.sopMenu")} ▾</summary>
                <div className="absolute top-11 right-0 z-30 flex w-56 flex-col gap-0.5 rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]">
                  <a href={`/api/export/insights?kind=sop&${exportQs}`} className="rounded-lg px-3 py-2.5 text-[13px] font-semibold hover:bg-chip">
                    {t("insights.sopExport")}
                  </a>
                </div>
              </details>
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
            <details className="rounded-xl border border-line">
              <summary className="cursor-pointer px-3 py-2.5 text-[13px] font-bold">{t("insights.sopList", { n: sopM.length })}</summary>
              <div className="max-h-[420px] overflow-auto border-t border-line p-1.5">
                <table className="w-full min-w-[680px] border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      {["sMonth", "sBranch", "sDoctor", "sType", "sAmount"].map((k) => (
                        <th key={k} className="px-2 py-2 font-bold">
                          {t(`perf.${k}`)}
                        </th>
                      ))}
                      {canSopInput ? <th aria-label={t("common.delete")} /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {sopM.map((s) => (
                      <tr key={s.id} className="border-b border-[#EEF4F5] last:border-0">
                        <td className="px-2 py-2 whitespace-nowrap">{monthLabel(s.month, locale)}</td>
                        <td className="px-2 py-2">{s.branch}</td>
                        <td className="px-2 py-2 font-semibold">{s.doctor}</td>
                        <td className="px-2 py-2">{t(`perf.sKinds.${SOP_KINDS[s.kind] ?? "other"}`)}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{rupiah(s.amount)}</td>
                        {canSopInput ? (
                          <td className="px-2 py-1 text-right">
                            <SopDelete id={s.id} />
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
          {canSopInput ? (
            <details className="rounded-xl border border-line">
              <summary className="cursor-pointer px-3 py-2.5 text-[13px] font-bold">{t("insights.sopInput")}</summary>
              <div className="border-t border-line p-3">
                <SopForm month={month} branches={branchList.map((b) => ({ id: b.id, name: b.name }))} doctors={doctors.map((d) => d.name ?? "").filter(Boolean)} />
              </div>
            </details>
          ) : null}
          {sopM.length ? <span className="text-xs text-muted">{SOP_KINDS.map((k, i) => `${t(`perf.sKinds.${k}`)}: ${sopM.filter((s) => s.kind === i).length}`).join(" · ")}</span> : null}
        </Card>
      ) : null}

      {(["refund", "voucher"] as const).filter((type) => see(type === "refund" ? "insRefund" : "insVoucher")).map((type) => {
        const list = comps.filter((c) => c.type === type);
        return (
          <Card key={type} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="m-0 text-base font-extrabold">{t(type === "refund" ? "insights.rfTitle" : "insights.vcTitle")}</h2>
                <span className="text-[13px] text-muted">{t(type === "refund" ? "insights.rfHint" : "insights.vcHint")}</span>
              </div>
              {can(perms, type === "refund" ? "insRefund" : "insVoucher", "X") ? (
                <a href={`/api/export/insights?${exportQs}&type=${type}`} className={btnCls("outline", "sm")}>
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
