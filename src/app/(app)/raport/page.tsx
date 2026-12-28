import { DateFilter } from "@/components/date-filter";
import { FilterBar } from "@/components/filter-bar";
import { BranchFilter } from "@/components/report-filters";
import { HeaderTools } from "@/components/header-tools";
import { Card, Kpi, PageHeader, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { list } from "@/i18n/shared";
import { dayKey, insightParams, monthLabel, raportWindow, windowMonths } from "@/lib/period";
import { queryOf, readBranches } from "@/lib/branch-filter";
import { satisfaction } from "@/lib/raport";
import { can, hasCards, type ModuleKey } from "@/lib/rbac";
import { branchesForUser } from "@/server/queries";
import { hasRaport, raportPeriod, spvBoards } from "@/server/raport";
import { requirePermission } from "@/server/session";
import { NotifyButton, PatientsImport, PatientsInput } from "./raport-client";

const PT_CLS: Record<number, string> = { 40: "bg-ok-soft text-ok", 30: "bg-mild-soft text-mild", 20: "bg-warn-soft text-warn", 0: "bg-special-soft text-special" };

export default async function RaportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("raport");
  const { t, locale, dict } = await getI18n();
  const sp = await searchParams;
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const branchList = await branchesForUser(user);
  const allIds = branchList.map((b) => b.id);
  // Whole months; the default is last month.
  const today = dayKey(new Date());
  const win = raportWindow(sp, today);
  const keys = windowMonths(win);
  const { ids, picked } = readBranches(sp, allIds);
  const month = keys[keys.length - 1];
  // Typing / importing the number of patients and sending the raport work on one month.
  const single = keys.length === 1;
  const canEdit = can(perms, "raportTable", "E") && single;
  const [all, spv] = await Promise.all([raportPeriod(keys, ids), spvBoards(keys, ids)]);
  const rows = picked ? all : all.filter(hasRaport);
  const dec = (n: number, d = 2) => (locale === "id" ? n.toFixed(d).replace(".", ",") : n.toFixed(d));
  const int = (n: number) => n.toLocaleString(locale === "id" ? "id-ID" : "en-US");
  const avgPsi = rows.length ? rows.reduce((a, r) => a + r.psi, 0) / rows.length : 0;
  // All branches together, with the same formula as each branch.
  const sum = { patients: rows.reduce((a, r) => a + r.patients, 0), complaints: rows.reduce((a, r) => a + r.complaints, 0) };
  const total = satisfaction(sum.patients, sum.complaints);
  const kpis = [
    { label: t("raport.k1"), value: rows.length ? dec(avgPsi) : "—", note: t("raport.kn1") },
    { label: t("raport.k2"), value: `${rows.filter((r) => r.points === 40).length} / ${rows.length}`, note: t("raport.kn2") },
    { label: t("raport.k3"), value: rows.filter((r) => r.points === 0).length, note: t("raport.kn3") },
    { label: t("raport.k4"), value: sum.complaints, note: t("raport.kn4") },
  ];
  const boards = [
    { title: t("raport.sp1"), hint: t("raport.sp1h"), rows: spv.filter((s) => s.responsive !== null).sort((a, b) => b.responsive! - a.responsive!), v: (s: (typeof spv)[number]) => `${s.responsive}%` },
    { title: t("raport.sp2"), hint: t("raport.sp2h"), rows: [...spv].sort((a, b) => b.ots - a.ots), v: (s: (typeof spv)[number]) => t("raport.cases", { n: s.ots }) },
    { title: t("raport.sp3"), hint: t("raport.sp3h"), rows: [...spv].sort((a, b) => b.handled - a.handled), v: (s: (typeof spv)[number]) => t("raport.cases", { n: s.handled }) },
  ];
  return (
    <>
      <PageHeader title="Raport Clinic" sub={t("raport.sub")} tools={<HeaderTools />} />
      {!hasCards(perms, "raport") ? <NoCards text={t("common.noCards")} /> : null}

      <FilterBar
        hint={t("raport.filterHint")}
        resetHref={win.per !== "pmonth" || win.exMonths.length || picked ? "/raport" : undefined}
        actions={
          can(perms, "raport", "X") ? (
            <a href={`/api/export/raport?${queryOf({ ...insightParams(win), b: picked?.join(",") })}`} className={btnCls("outline")}>
              {t("common.exportAll")}
            </a>
          ) : null
        }
      >
        <DateFilter win={win} today={today} monthly />
        <BranchFilter value={picked ?? []} options={branchList.map((b) => ({ value: b.id, label: b.name }))} />
      </FilterBar>

      {see("raportKpi") ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((k) => (
            <Kpi key={k.label} value={k.value} label={k.label} note={k.note} />
          ))}
        </div>
      ) : null}

      {see("raportTable") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("raport.tblTitle")}</h2>
              <span className="text-[13px] text-muted">{canEdit ? t("raport.tblHint") : single ? t("raport.tblHintRo") : t("raport.multiHint", { n: keys.length })}</span>
            </div>
            {canEdit ? <PatientsImport month={month} monthText={monthLabel(month, locale)} branches={branchList.filter((b) => ids.includes(b.id)).map((b) => b.name)} /> : null}
            {canEdit ? <NotifyButton month={month} summaries={rows.map((r) => ({ branchId: r.id, text: `PSI ${dec(r.psi)} · ${r.points} ${t("raport.pts")}` }))} /> : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1020px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  {["cBranch", "cTarget", "cLink", "cPat", "cCompl", "cPos", "cPosPct", "cHandling", "cLinkS", "cPosS", "cHandS", "cPsi", "cStd"].map((k) => (
                    <th key={k} className={cn("px-1.5 py-2 font-bold", k !== "cBranch" && "text-center")}>
                      {t(`raport.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-[#EEF4F5]">
                    <td className="px-1.5 py-2 font-bold">{r.name}</td>
                    <td className="px-1.5 py-2 text-center">{dec(r.target)}</td>
                    <td className="px-1.5 py-2 text-center">
                      {r.link === null ? "—" : dec(r.link)} <span className="text-xs text-muted">· {Math.round(r.la * 100)}%</span>
                      <span className="block text-[11px] text-muted">{t("raport.answers", { n: r.answers })}</span>
                    </td>
                    <td className="px-1.5 py-2 text-center">
                      {canEdit ? <PatientsInput key={`${month}-${r.patients}-${r.typed}`} branchId={r.id} month={month} value={r.patients} typed={r.typed} /> : r.patients}
                    </td>
                    <td className="px-1.5 py-2 text-center">{r.complaints}</td>
                    <td className="px-1.5 py-2 text-center">{r.positive}</td>
                    <td className="px-1.5 py-2 text-center font-bold">{dec(r.pa * 100)}%</td>
                    <td className="px-1.5 py-2 text-center">
                      {r.handling === null ? (
                        <>
                          100%<span className="block text-[11px] text-muted">{t("raport.noCase")}</span>
                        </>
                      ) : (
                        `${dec(r.handling, 1)}%`
                      )}
                    </td>
                    <td className="px-1.5 py-2 text-center">{dec(r.linkS)}</td>
                    <td className="px-1.5 py-2 text-center">{dec(r.posS)}</td>
                    <td className="px-1.5 py-2 text-center">{dec(r.handS)}</td>
                    <td className="px-1.5 py-2 text-center font-extrabold">{dec(r.psi)}</td>
                    <td className="px-1.5 py-2 text-center">
                      <span className={cn("inline-block min-w-9 rounded-full px-2.5 py-0.5 text-xs font-extrabold", PT_CLS[r.points])}>{r.points}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 ? (
                <tfoot>
                  <tr className="border-t border-line font-extrabold">
                    <td className="px-1.5 py-2.5" colSpan={3}>
                      {t("raport.total", { n: rows.length })}
                    </td>
                    <td className="px-1.5 py-2.5 text-center">{int(sum.patients)}</td>
                    <td className="px-1.5 py-2.5 text-center">{int(sum.complaints)}</td>
                    <td className="px-1.5 py-2.5 text-center">{int(total.satisfied)}</td>
                    <td className="px-1.5 py-2.5 text-center">{dec(total.share * 100)}%</td>
                    <td colSpan={6} />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {see("raportSpv") ? (
          <Card className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("raport.spvTitle")}</h2>
              <span className="text-[13px] text-muted">{t("raport.spvHint")}</span>
            </div>
            {spv.length ? (
              <div className="grid gap-4 md:grid-cols-3">
                {boards.map((b) => (
                  <div key={b.title} className="flex flex-col gap-2">
                    <span className="text-sm font-extrabold">{b.title}</span>
                    <span className="text-xs text-muted">{b.hint}</span>
                    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
                      {b.rows.slice(0, 5).map((s, i) => (
                        <li key={s.userId + s.branchId} className="flex items-center gap-2 text-[13px]">
                          <span className={cn("flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-extrabold", i === 0 ? "bg-[#F2B630] text-[#3A2A00]" : "bg-chip text-soft")}>
                            {i + 1}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-bold">{s.name}</span>
                            <span className="text-xs text-muted">SPV {s.branch}</span>
                          </span>
                          <span className="font-extrabold whitespace-nowrap">{b.v(s)}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            ) : (
              <p className="m-0 text-sm text-muted">{t("raport.noSpv")}</p>
            )}
          </Card>
        ) : null}
        <Card className="flex flex-col gap-2">
          <h2 className="m-0 text-base font-extrabold">{t("raport.howTitle")}</h2>
          <ul className="m-0 flex flex-col gap-1.5 pl-5 text-[13px] text-soft">
            {list(dict, "raport.how").map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
          <div className="mt-1 flex flex-col gap-1.5">
            {[
              [40, "PSI > 95,99"],
              [30, "93 < PSI ≤ 95,99"],
              [20, "90 ≤ PSI ≤ 93"],
              [0, "PSI < 90"],
            ].map(([p, rule]) => (
              <span key={p} className="flex items-center gap-2 text-[13px]">
                <span className={cn("inline-block min-w-9 rounded-full px-2.5 py-0.5 text-center text-xs font-extrabold", PT_CLS[p as number])}>{p}</span>
                {rule}
              </span>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
