import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { HeaderTools } from "@/components/header-tools";
import { Card, Kpi, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { monthLabel, pickMonth, recentMonths } from "@/lib/period";
import { can } from "@/lib/rbac";
import { LUXURY_ONLY, SURVEY_LOW, SURVEY_MIN_AVG, SURVEY_UNITS, avgScore, fmtScore, isAppreciation, isInput, minScore, needsReview } from "@/lib/survey";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { SHEET_STALE_MS, getSheetSetting } from "@/server/survey-sheet";
import { mostMentioned, surveyRows } from "@/server/surveys";
import { BatchList, ResponseTable, SheetConnect, SurveyImport } from "./survey-client";

const selectCls = "h-11 rounded-full border border-line-strong bg-white px-4 text-sm";

export default async function SurveysPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("survey");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const month = pickMonth(sp.month);
  const perms = user.role.permissions;
  const canManage = can(perms, "survey", "E");
  const { branches, users, surveyBatches } = schema;
  const allowed = await branchesForUser(user);
  const allowedIds = allowed.map((b) => b.id);
  const meta = allowedIds.length
    ? await db
        .select({ id: branches.id, name: branches.name, tier: branches.tier, picName: users.name, picId: branches.picUserId })
        .from(branches)
        .leftJoin(users, eq(users.id, branches.picUserId))
        .where(inArray(branches.id, allowedIds))
        .orderBy(branches.name)
    : [];
  const pics = [...new Map(meta.filter((m) => m.picId).map((m) => [m.picId!, m.picName ?? ""])).entries()];
  const pic = pics.some(([id]) => id === sp.pic) ? sp.pic : undefined;
  const scopeIds = meta.filter((m) => !pic || m.picId === pic).map((m) => m.id);
  const branchId = scopeIds.includes(sp.branch ?? "") ? sp.branch : undefined;
  const [rows, mentions, batches, sheet] = await Promise.all([
    surveyRows(month, scopeIds),
    mostMentioned(month, scopeIds),
    canManage
      ? db
          .select({ id: surveyBatches.id, fileName: surveyBatches.fileName, rowCount: surveyBatches.rowCount, importedAt: surveyBatches.importedAt, by: users.name })
          .from(surveyBatches)
          .innerJoin(users, eq(users.id, surveyBatches.importedById))
          .where(and(eq(surveyBatches.month, month)))
          .orderBy(desc(surveyBatches.importedAt))
      : Promise.resolve([]),
    getSheetSetting(),
  ]);
  // eslint-disable-next-line react-hooks/purity -- compared once per request
  const now = Date.now();
  const sheetStale = Boolean(sheet && (!sheet.syncedAt || now - new Date(sheet.syncedAt).getTime() > SHEET_STALE_MS));
  const shown = branchId ? rows.filter((r) => r.branchId === branchId) : rows;
  const kpis = [
    { label: t("survey.k1"), value: shown.length },
    // Answers that were tagged or raised as a complaint have been reviewed.
    { label: t("survey.k2"), value: shown.filter(needsReview).length, tone: "danger" as const },
    { label: t("survey.k3"), value: shown.filter((r) => r.complaintId).length },
    { label: t("survey.k4"), value: shown.filter((r) => isAppreciation(r.tag) || isInput(r.tag)).length },
  ];
  const avgOf = (list: typeof rows, u: string) => {
    const v = list.map((r) => r.scores[u]).filter((n): n is number => typeof n === "number");
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const recap = meta
    .filter((m) => scopeIds.includes(m.id))
    .map((m) => {
      const list = rows.filter((r) => r.branchId === m.id);
      const luxury = (m.tier ?? "").toLowerCase().startsWith("lux");
      const units = SURVEY_UNITS.map((u) => (LUXURY_ONLY.includes(u) && !luxury ? null : avgOf(list, u)));
      const all = list.map((r) => avgScore(r.scores)).filter((n): n is number => n !== null);
      return { ...m, units, luxury, total: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null, n: list.length };
    })
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const q = (extra: Record<string, string | undefined>) =>
    "/surveys?" + new URLSearchParams(Object.entries({ month, pic, ...extra }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const current = branchId ? meta.find((m) => m.id === branchId) : undefined;

  return (
    <>
      <PageHeader title={t("survey.title")} sub={t("survey.sub")}>
        <AutoForm action="/surveys" className="flex flex-wrap items-center gap-2.5">
          <select name="month" defaultValue={month} aria-label={t("survey.fMonth")} className={selectCls}>
            {recentMonths(12).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, locale)}
              </option>
            ))}
          </select>
          {pics.length > 1 ? (
            <select name="pic" defaultValue={pic ?? ""} aria-label={t("survey.fPic")} className={selectCls}>
              <option value="">{t("survey.allPic")}</option>
              {pics.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
          <select name="branch" defaultValue={branchId ?? ""} aria-label={t("common.branch")} className={selectCls}>
            <option value="">{t("dash.allBranches")}</option>
            {meta
              .filter((m) => scopeIds.includes(m.id))
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
          </select>
        </AutoForm>
        {can(perms, "survey", "X") ? (
          <a href={`/api/export/surveys?month=${month}${branchId ? `&branch=${branchId}` : ""}`} className={btnCls("outline")}>
            {t("common.exportAll")}
          </a>
        ) : null}
        <HeaderTools />
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Kpi key={k.label} value={k.value} label={k.label} tone={k.tone && k.value ? k.tone : undefined} />
        ))}
      </div>

      {can(perms, "survey", "C") || sheet ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("survey.sheetTitle")}</h2>
            <span className="text-[13px] text-muted">{t("survey.sheetHint")}</span>
          </div>
          <SheetConnect
            canManage={can(perms, "survey", "C")}
            url={sheet?.url ?? ""}
            stale={sheetStale}
            error={sheet?.lastError ?? ""}
            status={sheet?.syncedAt ? t("survey.sheetStatus", { at: fmtDate(new Date(sheet.syncedAt), locale, true), n: sheet.lastAdded }) : t("survey.sheetNever")}
          />
          {can(perms, "survey", "C") ? (
            <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-[13px] font-bold text-soft">{t("survey.csvBackup")}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <div className="flex flex-wrap items-start gap-3">
                  <span className="min-w-0 flex-1 text-[13px] text-muted">{t("survey.importHint")}</span>
                  <a href="/api/surveys/template" className={btnCls("ghost", "sm")}>
                    {t("survey.template")}
                  </a>
                </div>
                <SurveyImport month={month} monthText={monthLabel(month, locale)} />
              </div>
            </details>
          ) : null}
          {batches.length ? <BatchList batches={batches.map((b) => ({ id: b.id, fileName: b.fileName, rowCount: b.rowCount, meta: `${b.by} · ${fmtDate(b.importedAt, locale, true)}` }))} /> : null}
        </Card>
      ) : null}

      <div className="flex flex-col gap-4">
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">{t("survey.recapTitle")}</h2>
            <span className="text-[13px] text-muted">{t("survey.recapHint", { min: fmtScore(SURVEY_MIN_AVG, locale) })}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-2 py-2 font-bold">{t("common.branch")}</th>
                  <th className="px-2 py-2 font-bold">{t("survey.tier")}</th>
                  <th className="px-2 py-2 font-bold">{t("survey.fPic")}</th>
                  {SURVEY_UNITS.map((u) => (
                    <th key={u} className="px-2 py-2 text-center font-bold">
                      {t(`survey.unit.${u}`)}
                      {LUXURY_ONLY.includes(u) ? "*" : ""}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-center font-bold">{t("survey.avg")}</th>
                  <th className="px-2 py-2 text-center font-bold">{t("survey.count")}</th>
                </tr>
              </thead>
              <tbody>
                {recap.map((r) => (
                  <tr key={r.id} className={cn("border-b border-[#EEF4F5]", r.id === branchId && "bg-brand-soft")}>
                    <td className="px-2 py-2 font-bold">
                      <Link href={q({ branch: r.id })} className="inline-flex min-h-11 items-center text-brand-dark hover:underline sm:min-h-0">
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-2 py-2">{r.tier ?? "—"}</td>
                    <td className="px-2 py-2">{r.picName ?? "—"}</td>
                    {r.units.map((v, i) => (
                      <td key={i} className={cn("px-2 py-2 text-center", v !== null && v < SURVEY_MIN_AVG && "bg-special-soft font-bold text-special")}>
                        {v === null ? "—" : fmtScore(v, locale)}
                      </td>
                    ))}
                    <td className={cn("px-2 py-2 text-center font-extrabold", r.total !== null && r.total < SURVEY_MIN_AVG && "text-special")}>{fmtScore(r.total, locale)}</td>
                    <td className="px-2 py-2 text-center">{r.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <span className="text-xs text-muted">{t("survey.luxNote")}</span>
        </Card>

        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-base font-extrabold">Most Mentioned Name</h2>
            <span className="text-[13px] text-muted">{t("survey.mmHint")}</span>
          </div>
          {mentions.length ? (
            <ol className="m-0 grid list-none gap-x-6 gap-y-2 p-0 sm:grid-cols-2 xl:grid-cols-4">
              {mentions.map((m, i) => (
                <li key={m.name} className="flex items-center gap-2.5 text-[13px]">
                  <span className={cn("flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-extrabold", i === 0 ? "bg-[#F2B630] text-[#3A2A00]" : "bg-chip text-soft")}>
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-bold">{m.name}</span>
                    <span className="text-xs text-muted">
                      {m.branch} · Google {m.gr} · {t("survey.mmSurvey")} {m.sv}
                    </span>
                  </span>
                  <span className="text-base font-extrabold">{m.gr + m.sv}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
          )}
        </Card>
      </div>

      {current ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("survey.detailTitle", { branch: current.name })}</h2>
            <Link href={q({})} className={btnCls("ghost", "sm") + " ml-auto"}>
              {t("common.close")}
            </Link>
          </div>
          {!canManage ? <span className="text-[13px] text-muted">{t("survey.privacy")}</span> : null}
          {shown.length ? (
            <ResponseTable
              units={SURVEY_UNITS.map((u) => t(`survey.unit.${u}`))}
              canManage={canManage}
              canRaise={canManage && can(perms, "log", "C")}
              items={shown.map((r) => ({
                id: r.id,
                when: fmtDate(r.submittedAt, locale, true),
                scores: SURVEY_UNITS.map((u) => (typeof r.scores[u] === "number" ? r.scores[u] : null)),
                low: (minScore(r.scores) ?? 5) <= SURVEY_LOW,
                doctor: r.doctorName ?? "",
                comment: r.comment ?? "",
                name: canManage ? (r.respondentName ?? "") : "",
                phone: canManage ? (r.respondentPhone ?? "") : "",
                tag: canManage ? (r.tag ?? "") : "",
                aspect: canManage ? (r.aspect ?? "") : "",
                mentioned: canManage ? (r.mentionedName ?? "") : "",
                complaintCode: r.complaintCode,
              }))}
            />
          ) : (
            <p className="m-0 text-sm text-muted">{t("common.empty")}</p>
          )}
        </Card>
      ) : (
        <p className="m-0 text-[13px] text-muted">{t("survey.pickBranch")}</p>
      )}
    </>
  );
}
