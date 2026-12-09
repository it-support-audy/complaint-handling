import Link from "next/link";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { Donut, PALETTE, StackedBars } from "@/components/charts";
import { HeaderTools } from "@/components/header-tools";
import { Card, PageHeader, btnCls } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { SEVERITIES, SPECIALISTS } from "@/lib/domain";
import { monthKey, monthLabel, monthsBetween } from "@/lib/period";
import { can } from "@/lib/rbac";
import { fetchHistory, handledBy, historyQuery, historyStatus, readHistoryFilter } from "@/server/history";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { HistoryTable, type HistoryItem } from "./history-table";

const selectCls = "h-11 max-w-52 rounded-full border border-line-strong bg-white px-4 text-sm";
const SEV_COLOR = { mild: "#2F86C1", hard: "#D9822B", special: "#A63A22" } as const;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("history");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const f = readHistoryFilter((k) => sp[k]);
  const { completions, taxonomyNodes, taxonomyUnits } = schema;
  const [rows, branchList, doctors, domains, units] = await Promise.all([
    fetchHistory(user, f),
    branchesForUser(user),
    db
      .selectDistinct({ name: completions.doctorName })
      .from(completions)
      .where(and(isNotNull(completions.doctorName), sql`${completions.doctorName} <> ''`))
      .orderBy(asc(completions.doctorName)),
    db.select().from(taxonomyNodes).where(eq(taxonomyNodes.level, 1)).orderBy(asc(taxonomyNodes.position)),
    db.select().from(taxonomyUnits).orderBy(asc(taxonomyUnits.position)),
  ]);
  const now = new Date();
  const query = historyQuery(f);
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
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value], i) => ({ label, value, color: PALETTE[i % PALETTE.length] }));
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
  const canExport = can(user.role.permissions, "history", "X");
  const filtered = Boolean(f.doctor || f.spec || f.domain || f.unit || f.branch || f.period !== "3m");

  return (
    <>
      <PageHeader title={t("history.title")} sub={t("history.sub")}>
        <HeaderTools />
      </PageHeader>

      <Card className="flex flex-col gap-3">
        <AutoForm action="/history" className="flex flex-wrap items-center gap-2.5">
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
          <select name="branch" defaultValue={f.branch ?? ""} aria-label={t("common.branch")} className={selectCls}>
            <option value="">{t("dash.allBranches")}</option>
            {branchList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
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
            <Link href="/history" className={btnCls("ghost", "sm")}>
              {t("history.reset")}
            </Link>
          ) : null}
        </AutoForm>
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

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("history.perMonth")}</h2>
          <StackedBars groups={byMonth} />
        </Card>
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("history.byCategory")}</h2>
          <Donut parts={countBy((r) => r.categoryLabel)} empty={t("common.empty")} />
        </Card>
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("history.byHandler")}</h2>
          <Donut
            parts={(["patrel", "branch"] as const).map((k, i) => ({ label: t(`history.handler.${k}`), value: rows.filter((r) => handledBy(r) === k).length, color: PALETTE[i] }))}
            empty={t("common.empty")}
          />
        </Card>
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("history.byTreatment")}</h2>
          <Donut parts={countBy((r) => r.treatmentLabel)} empty={t("common.empty")} />
        </Card>
      </div>

      <Card className="flex flex-col gap-3">
        <h2 className="m-0 text-base font-extrabold">{t("history.listTitle")}</h2>
        <HistoryTable items={items} />
      </Card>
    </>
  );
}
