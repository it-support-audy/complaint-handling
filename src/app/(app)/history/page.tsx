import Link from "next/link";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { ReportFilters } from "@/components/report-filters";
import { Donut, PALETTE, StackedBars } from "@/components/charts";
import { HeaderTools } from "@/components/header-tools";
import { Card, PageHeader, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { SEVERITIES } from "@/lib/domain";
import { monthKey, monthLabel, monthsBetween } from "@/lib/period";
import { COMPLAINT_DELETE_ROLE, can, hasCards, type ModuleKey } from "@/lib/rbac";
import { fetchHistory, handledBy, historyQuery, historyStatus, isUnobjective, readHistoryFilter } from "@/server/history";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { HistoryTable, type HistoryItem } from "./history-table";

const selectCls = "h-11 max-w-52 rounded-full border border-line-strong bg-white px-4 text-sm";
const SEV_COLOR = {
  mild: "#2F86C1",
  hard: "#D9822B",
  special: "#A63A22",
} as const;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("history");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const f = readHistoryFilter((k) => sp[k]);
  const { completions, taxonomyNodes, taxonomyUnits } = schema;
  const [verified, branchList, doctors, domains, units, categories] = await Promise.all([
    fetchHistory(user, f, { verified: true }),
    branchesForUser(user),
    db
      .selectDistinct({ name: completions.doctorName })
      .from(completions)
      .where(and(isNotNull(completions.doctorName), sql`${completions.doctorName} <> ''`))
      .orderBy(asc(completions.doctorName)),
    db.select().from(taxonomyNodes).where(eq(taxonomyNodes.level, 1)).orderBy(asc(taxonomyNodes.position)),
    db.select().from(taxonomyUnits).orderBy(asc(taxonomyUnits.position)),
    db.select().from(taxonomyNodes).where(eq(taxonomyNodes.level, 2)).orderBy(asc(taxonomyNodes.position)),
  ]);
  const now = new Date();
  const query = historyQuery(f);
  // Unobjective complaints have their own list; the charts and the main list leave them out.
  const lists = { complaints: verified.filter((r) => !isUnobjective(r)), unobjective: verified.filter(isUnobjective) };
  const list = f.unobjective ? "unobjective" : "complaints";
  const rows = lists[list];
  const months = monthsBetween(f.from.slice(0, 7), f.to.slice(0, 7)).slice(-12);
  const byMonth = months.map((m) => ({
    label: monthLabel(m, locale, true),
    parts: SEVERITIES.map((s) => ({
      label: t(`enums.severity.${s}`),
      value: rows.filter((r) => monthKey(r.createdAt) === m && r.severity === s).length,
      color: SEV_COLOR[s],
    })),
  }));
  const countBy = (key: (r: (typeof rows)[number]) => string | null | undefined) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = key(r) || t("history.unset");
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, value], i) => ({
        label,
        value,
        color: PALETTE[i % PALETTE.length],
      }));
  };
  const items: HistoryItem[] = rows.map((r) => ({
    code: r.code ?? "",
    createdAt: r.createdAt.toISOString(),
    treatmentDate: r.treatmentDate,
    source: t(`enums.source.${r.source}`),
    patient: r.patientName,
    branch: r.branchName,
    doctor: r.doctorName ?? "",
    specialist: r.specialist ?? "",
    category: t(`enums.category.${r.category}`),
    classification: r.classification ?? "",
    unit: r.unitName ?? "",
    domain: r.domainLabel ?? "",
    taxCategory: r.categoryLabel ?? "",
    status: historyStatus(r, now),
    score: r.score,
    trx: r.transactionValue,
    feedback: r.patientResponse === "pos" ? "pos" : r.patientResponse === "neg" ? "neg" : null,
    summary: r.summary,
    chronology: r.finalChronology || r.chronologyText,
    solution: r.solutionText ?? "",
    rootCause: r.rootCause ?? "",
  }));
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const canExport = can(perms, "history", "X");
  const filtered = Boolean(f.doctor || f.spec || f.domain || f.category || f.unit || f.branch || f.period !== "3m");

  return (
    <>
      <PageHeader title={t("history.title")} sub={t("history.sub")} tools={<HeaderTools />} />
      {!hasCards(perms, "history") ? <NoCards text={t("common.noCards")} /> : null}

      <nav aria-label={t("history.lists")} className="flex flex-wrap gap-2">
        {(["complaints", "unobjective"] as const).map((k) => (
          <Link
            key={k}
            href={`/history?${historyQuery({ ...f, unobjective: k === "unobjective" })}`}
            aria-current={list === k ? "page" : undefined}
            className={cn("inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold sm:min-h-9", list === k ? "bg-brand text-white" : "bg-chip text-soft")}
          >
            {t(`history.list.${k}`)} <span className="font-extrabold">{lists[k].length}</span>
          </Link>
        ))}
      </nav>
      {f.unobjective ? <p className="m-0 text-[13px] text-muted">{t("history.unobjectiveHint")}</p> : null}

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <ReportFilters
            doctor={f.doctor ?? ""}
            spec={f.spec ?? ""}
            category={f.category ?? ""}
            unit={f.unit ?? ""}
            branch={f.branch ?? ""}
            doctors={doctors.map((d) => d.name ?? "").filter(Boolean)}
            categories={categories.map((c) => ({
              value: c.id,
              label: c.label,
              hint: domains.find((d) => d.id === c.parentId)?.label,
            }))}
            units={units.map((u) => ({ value: u.id, label: u.name }))}
            branches={branchList.map((b) => ({ value: b.id, label: b.name }))}
          />
          <AutoForm action="/history" className="contents">
            {(["doctor", "spec", "category", "unit", "branch"] as const).map((k) => (f[k] ? <input key={k} type="hidden" name={k} value={f[k]} /> : null))}
            {f.unobjective ? <input type="hidden" name="list" value="unobjective" /> : null}
            <select name="period" defaultValue={f.period} aria-label={t("history.fPeriod")} className={selectCls}>
              <option value="3m">{t("history.p3m")}</option>
              <option value="year">{t("history.pYear")}</option>
              <option value="custom">{t("history.pCustom")}</option>
            </select>
            {f.period === "custom" ? (
              <>
                <input type="date" name="from" defaultValue={f.from} aria-label={t("history.from")} className={selectCls} />
                <input type="date" name="to" defaultValue={f.to} aria-label={t("history.to")} className={selectCls} />
              </>
            ) : null}
            {filtered ? (
              <Link href={f.unobjective ? "/history?list=unobjective" : "/history"} className={btnCls("ghost", "sm")}>
                {t("history.reset")}
              </Link>
            ) : null}
          </AutoForm>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-[13px] text-muted">
          <span>{t("history.range", { from: f.from, to: f.to, n: rows.length })}</span>
          {canExport ? (
            <span className="ml-auto flex gap-2">
              <a href={`/api/export/history?${query}&fmt=xlsx`} className={btnCls("outline", "sm")}>
                Excel (.xlsx)
              </a>
              <a href={`/api/export/history?${query}&fmt=csv`} className={btnCls("outline", "sm")}>
                CSV
              </a>
            </span>
          ) : null}
        </div>
      </Card>

      {!f.unobjective && (["historyMonth", "historyCategory", "historyHandler", "historyTreatment"] as const).some(see) ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {see("historyMonth") ? (
            <Card className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-extrabold">{t("history.perMonth")}</h2>
              <StackedBars groups={byMonth} />
            </Card>
          ) : null}
          {see("historyCategory") ? (
            <Card className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-extrabold">{t("history.byCategory")}</h2>
              <Donut parts={countBy((r) => r.categoryLabel)} empty={t("common.empty")} />
            </Card>
          ) : null}
          {see("historyHandler") ? (
            <Card className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-extrabold">{t("history.byHandler")}</h2>
              <Donut
                parts={(["patrel", "branch"] as const).map((k, i) => ({
                  label: t(`history.handler.${k}`),
                  value: rows.filter((r) => handledBy(r) === k).length,
                  color: PALETTE[i],
                }))}
                empty={t("common.empty")}
              />
            </Card>
          ) : null}
          {see("historyTreatment") ? (
            <Card className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-extrabold">{t("history.byTreatment")}</h2>
              <Donut parts={countBy((r) => r.treatmentLabel)} empty={t("common.empty")} />
            </Card>
          ) : null}
        </div>
      ) : null}

      {see("historyList") ? (
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t(f.unobjective ? "history.listUnobjective" : "history.listTitle")}</h2>
          <HistoryTable items={items} canEdit={can(perms, "perfTax", "E")} canDelete={user.role.key === COMPLAINT_DELETE_ROLE} />
        </Card>
      ) : null}
    </>
  );
}
