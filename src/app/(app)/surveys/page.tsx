import Link from "next/link";
import { cookies } from "next/headers";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { DateFilter } from "@/components/date-filter";
import { FilterBar } from "@/components/filter-bar";
import { HeaderTools } from "@/components/header-tools";
import { HideableCard } from "@/components/hideable-card";
import { BranchFilter, FilterSelect, ReportFilters } from "@/components/report-filters";
import { Card, Kpi, PageHeader, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { queryOf, readBranches } from "@/lib/branch-filter";
import { SPECIALISTS, specialistOf } from "@/lib/domain";
import { dayKey, insightParams, insightWindow, monthLabel } from "@/lib/period";
import { can, canSeePatrelScore, hasCards, type ModuleKey } from "@/lib/rbac";
import { LUXURY_ONLY, SURVEY_LOW, SURVEY_MIN_AVG, SURVEY_UNITS, avgScore, fmtScore, isAppreciation, isInput, minScore, needsReview } from "@/lib/survey";
import { branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { SHEET_STALE_MS, listSheetSettings } from "@/server/survey-sheet";
import { listWorkbooks, sheetsAccount } from "@/server/survey-workbook";
import { mostMentioned, surveyDoctors, surveyRows } from "@/server/surveys";
import { BatchList, ResponseTable, SheetConnect, SurveyImport } from "./survey-client";

/** Connecting a spreadsheet (a server action of this page) reads for up to 25 seconds. */
export const maxDuration = 60;

/** Set in the browser of someone who hid the Google Sheets card. */
const HIDE_SHEETS = "survey_sheets_hidden";

export default async function SurveysPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("survey");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  // The Patient Relation score is shown only to Patrel leadership and IT; hidden from the survey tables otherwise.
  const unitKeys = SURVEY_UNITS.filter((u) => canSeePatrelScore(user.role.key) || u !== "patrel");
  const canManage = can(perms, "surveyAnswers", "E");
  const canImport = can(perms, "surveySheet", "C");
  const { branches, users, surveyBatches } = schema;
  const allowed = await branchesForUser(user);
  const allowedIds = allowed.map((b) => b.id);
  const today = dayKey(new Date());
  const win = insightWindow(sp, today);
  const { ids, picked } = readBranches(sp, allowedIds);
  // A chosen doctor decides the specialist.
  const doctor = (sp.doctor ?? "").trim() || undefined;
  const spec = doctor ? specialistOf(doctor) || undefined : SPECIALISTS.find((s) => s === sp.spec);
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
  const scopeIds = meta.filter((m) => (!pic || m.picId === pic) && ids.includes(m.id)).map((m) => m.id);
  // Branch whose answers are open below the recap ("d" = detail).
  const branchId = scopeIds.includes(sp.d ?? "") ? sp.d : undefined;
  const [rows, doctors, mentions, batches, sheets, books, account] = await Promise.all([
    surveyRows(win, scopeIds, { doctor, spec }),
    surveyDoctors(win, scopeIds),
    mostMentioned(win, scopeIds, 8, { doctor, spec }),
    can(perms, "surveySheet", "E") && user.role.scope === "all"
      ? db
          .select({ id: surveyBatches.id, fileName: surveyBatches.fileName, rowCount: surveyBatches.rowCount, importedAt: surveyBatches.importedAt, by: users.name })
          .from(surveyBatches)
          .innerJoin(users, eq(users.id, surveyBatches.importedById))
          .where(and(inArray(surveyBatches.month, win.keys)))
          .orderBy(desc(surveyBatches.importedAt))
      : Promise.resolve([]),
    listSheetSettings(),
    see("surveySheet") ? listWorkbooks() : Promise.resolve([]),
    see("surveySheet") ? sheetsAccount() : Promise.resolve(null),
  ]);
  // eslint-disable-next-line react-hooks/purity -- compared once per request
  const now = Date.now();
  const sheetStale = sheets.some((s) => !s.syncedAt || now - new Date(s.syncedAt).getTime() > SHEET_STALE_MS);
  const booksStale = Boolean(account) && books.some((w) => w.pending.length || !w.syncedAt || now - new Date(w.syncedAt).getTime() > SHEET_STALE_MS);
  const branchName = new Map(allowed.map((b) => [b.id, b.name]));
  // Branch sheets of other branches are not shown to someone who only sees some branches.
  const visibleSheets = sheets.filter((s) => !s.branchId || allowedIds.includes(s.branchId));
  const links = [...visibleSheets, ...books];
  const lastSync = links.map((l) => l.syncedAt ?? "").sort().at(-1);
  // The numbers on top follow the filter only; those of the open branch are shown with its answers.
  const countsOf = (list: typeof rows) => [
    { label: t("survey.k1"), value: list.length },
    // Answers that were tagged or raised as a complaint have been reviewed.
    { label: t("survey.k2"), value: list.filter(needsReview).length, tone: "danger" as const },
    { label: t("survey.k3"), value: list.filter((r) => r.complaintId).length },
    { label: t("survey.k4"), value: list.filter((r) => isAppreciation(r.tag) || isInput(r.tag)).length },
  ];
  const kpis = countsOf(rows);
  const shown = branchId ? rows.filter((r) => r.branchId === branchId) : [];
  const avgOf = (list: typeof rows, u: string) => {
    const v = list.map((r) => r.scores[u]).filter((n): n is number => typeof n === "number");
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const recap = meta
    .filter((m) => scopeIds.includes(m.id))
    .map((m) => {
      const list = rows.filter((r) => r.branchId === m.id);
      const luxury = (m.tier ?? "").toLowerCase().startsWith("lux");
      const units = unitKeys.map((u) => (LUXURY_ONLY.includes(u) && !luxury ? null : avgOf(list, u)));
      const all = list.map((r) => avgScore(r.scores)).filter((n): n is number => n !== null);
      return { ...m, units, luxury, total: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null, n: list.length };
    })
    // With a doctor or specialist chosen, only the branches they were rated in.
    .filter((r) => r.n || !(doctor || spec))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const filter = { ...insightParams(win), doctor, spec, b: picked?.join(",") };
  const q = (extra: Record<string, string | undefined>) => "/surveys?" + queryOf({ ...filter, pic, ...extra });
  /** Opens the answers of a branch and goes to them: they are below the recap. */
  const detail = (id: string) => `${q({ d: id })}#jawaban`;
  const current = branchId ? meta.find((m) => m.id === branchId) : undefined;

  return (
    <>
      <PageHeader title={t("survey.title")} sub={t("survey.sub")} tools={<HeaderTools />} />
      {!hasCards(perms, "survey") ? <NoCards text={t("common.noCards")} /> : null}

      <FilterBar
        hint={t("survey.filterHint")}
        resetHref={win.per !== "month" || win.exDays.length || win.exMonths.length || doctor || spec || pic || picked ? "/surveys" : undefined}
        actions={
          can(perms, "survey", "X") ? (
            <a href={`/api/export/surveys?${queryOf({ ...filter, pic })}`} className={btnCls("outline")}>
              {t("common.exportAll")}
            </a>
          ) : null
        }
      >
        <DateFilter win={win} today={today} />
        <ReportFilters doctor={doctor ?? ""} spec={spec ?? ""} doctors={doctor && !doctors.includes(doctor) ? [doctor, ...doctors] : doctors} />
        {pics.length > 1 ? <FilterSelect name="pic" label={t("survey.fPic")} value={pic ?? ""} options={pics.map(([value, label]) => ({ value, label }))} allLabel={t("survey.allPic")} /> : null}
        <BranchFilter value={picked ?? []} options={allowed.map((b) => ({ value: b.id, label: b.name }))} />
      </FilterBar>

      {see("surveyKpi") ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((k) => (
            <Kpi key={k.label} value={k.value} label={k.label} tone={k.tone && k.value ? k.tone : undefined} />
          ))}
        </div>
      ) : null}

      {see("surveySheet") && (canImport || visibleSheets.length || books.length) ? (
        <HideableCard
          cookie={HIDE_SHEETS}
          hidden={(await cookies()).has(HIDE_SHEETS)}
          title={t("survey.sheetTitle")}
          hint={t("survey.sheetHint")}
          summary={
            links.length
              ? t("survey.sheetSummary", { n: links.length, at: lastSync ? fmtDate(new Date(lastSync), locale, true) : "—" })
              : t("survey.sheetSummaryNone")
          }
          warn={links.some((l) => l.lastError) || books.some((w) => Object.keys(w.unknown).length) ? t("survey.sheetCheck") : undefined}
        >
          <SheetConnect
            canManage={canImport}
            stale={sheetStale}
            booksStale={booksStale}
            account={{ connected: Boolean(account), email: account?.email ?? null, canConnect: can(perms, "integGbp", "V") }}
            books={books.map((w) => {
              const groups = Object.keys(w.counts).filter((g) => w.counts[g]);
              const total = groups.reduce((n, g) => n + w.counts[g], 0);
              // Connections last read before answers followed their timestamp have no months yet, only tabs.
              const months = new Set(groups.flatMap((g) => w.months?.[g] ?? [g]));
              return {
                id: w.id,
                title: w.title,
                total,
                error: w.lastError ?? "",
                pending: w.pending.length,
                saved: t("survey.bookSaved", { n: total.toLocaleString(locale === "id" ? "id-ID" : "en-US"), m: months.size }),
                status: w.syncedAt ? t("survey.sheetStatus", { at: fmtDate(new Date(w.syncedAt), locale, true), n: w.lastAdded }) : t("survey.sheetNever"),
                unknown: Object.entries(w.unknown).map(([name, list]) => ({ name, months: list.map((m) => (m === "?" ? "—" : monthLabel(m, locale, true))).join(", ") })),
              };
            })}
            branches={allowed.map((b) => ({ id: b.id, name: b.name }))}
            sheets={visibleSheets.map((s) => ({
              branchId: s.branchId ?? null,
              name: s.branchId ? (branchName.get(s.branchId) ?? "—") : t("survey.sheetShared"),
              url: s.url,
              error: s.lastError ?? "",
              status: s.syncedAt ? t("survey.sheetStatus", { at: fmtDate(new Date(s.syncedAt), locale, true), n: s.lastAdded }) : t("survey.sheetNever"),
            }))}
          />
          {canImport ? (
            <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-[13px] font-bold text-soft">{t("survey.csvBackup")}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <div className="flex flex-wrap items-start gap-3">
                  <span className="min-w-0 flex-1 text-[13px] text-muted">{t("survey.importHint")}</span>
                  <a href="/api/surveys/template" className={btnCls("ghost", "sm")}>
                    {t("survey.template")}
                  </a>
                </div>
                <SurveyImport />
              </div>
            </details>
          ) : null}
          {batches.length ? <BatchList batches={batches.map((b) => ({ id: b.id, fileName: b.fileName, rowCount: b.rowCount, meta: `${b.by} · ${fmtDate(b.importedAt, locale, true)}` }))} /> : null}
        </HideableCard>
      ) : null}

      {see("surveyRecap") || see("surveyMention") ? (
        <div className="flex flex-col gap-4">
          {see("surveyRecap") ? (
            <Card className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <h2 className="m-0 text-base font-extrabold">{t("survey.recapTitle")}</h2>
                <span className="text-[13px] text-muted">{t("survey.recapHint", { min: fmtScore(SURVEY_MIN_AVG, locale) })}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1180px] border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-2 py-2 font-bold">{t("common.branch")}</th>
                      <th className="px-2 py-2 font-bold">{t("survey.tier")}</th>
                      <th className="px-2 py-2 font-bold">{t("survey.fPic")}</th>
                      {unitKeys.map((u) => (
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
                          <Link href={detail(r.id)} className="inline-flex min-h-11 items-center text-brand-dark hover:underline sm:min-h-0">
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
          ) : null}

          {see("surveyMention") ? (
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
          ) : null}
        </div>
      ) : null}

      {!see("surveyAnswers") ? null : current ? (
        <Card id="jawaban" className="flex scroll-mt-20 flex-col lg:scroll-mt-4 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("survey.detailTitle", { branch: current.name })}</h2>
            <Link href={q({})} scroll={false} className={btnCls("ghost", "sm") + " ml-auto"}>
              {t("common.close")}
            </Link>
          </div>
          <span className="text-[13px] font-semibold text-soft">
            {countsOf(shown)
              .map((k) => `${k.label}: ${k.value}`)
              .join(" · ")}
          </span>
          {!canManage ? <span className="text-[13px] text-muted">{t("survey.privacy")}</span> : null}
          {shown.length ? (
            <ResponseTable
              units={unitKeys.map((u) => t(`survey.unit.${u}`))}
              canManage={canManage}
              canRaise={canManage && can(perms, "log", "C")}
              items={shown.map((r) => ({
                id: r.id,
                when: fmtDate(r.submittedAt, locale, true),
                scores: unitKeys.map((u) => (typeof r.scores[u] === "number" ? r.scores[u] : null)),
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
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[13px] text-muted">{t("survey.pickBranch")}</p>
          {/* Without the recap table there is no branch name to click. */}
          {!see("surveyRecap") ? (
            <div className="flex flex-wrap gap-1.5">
              {recap.map((r) => (
                <Link key={r.id} href={detail(r.id)} className="inline-flex min-h-11 items-center rounded-full bg-chip px-3 py-1.5 text-xs font-bold text-soft sm:min-h-0">
                  {r.name} · {r.n}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
