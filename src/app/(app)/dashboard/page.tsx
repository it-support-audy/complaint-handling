import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AutoForm } from "@/components/auto-form";
import { PeriodSlicer } from "@/components/period-slicer";
import { HeaderTools } from "@/components/header-tools";
import { Avatar, Card, PageHeader, Pill, SLA_TONE, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, list } from "@/i18n/shared";
import { parseLayout } from "@/lib/dash";
import { SEVERITIES, SOURCES, STAGE_CLOSED, type Severity } from "@/lib/domain";
import { monthKey } from "@/lib/period";
import { can, hasCards, type ModuleKey } from "@/lib/rbac";
import { parseOptionalSlicer, slicerQuery } from "@/lib/slicer";
import { DashCards } from "./dash-cards";
import { branchesForUser, fetchComplaints, slaInfo } from "@/server/queries";
import { requirePermission } from "@/server/session";

/** "Stuck at" blocks, most serious first, each in its own colour. */
const STUCK: { severity: Severity; bar: string }[] = [
  { severity: "special", bar: "bg-[#A63A22]" },
  { severity: "hard", bar: "bg-[#D9822B]" },
  { severity: "mild", bar: "bg-[#2F86C1]" },
];

const selectCls = "h-11 rounded-full border border-line-strong bg-white px-4 text-base sm:text-sm";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("dash");
  const { t, locale, dict } = await getI18n();
  const sp = await searchParams;
  const status = sp.status === "closed" || sp.status === "all" ? sp.status : "open";
  const branchList = await branchesForUser(user);
  // Year → months → branches; no year = all time (open cases of any month).
  const per = parseOptionalSlicer(sp, branchList.map((b) => b.id));
  const thisYear = Number(monthKey().slice(0, 4));
  const [rows, [me]] = await Promise.all([
    fetchComplaints(user, {
      mod: "dash",
      counted: true,
      status: status === "all" ? undefined : status,
      branchIds: per.pickedBranches,
      from: per.range?.[0],
      to: per.range?.[1],
    }).then((list) => (per.keys ? list.filter((r) => per.keys.has(monthKey(r.createdAt))) : list)),
    db.select({ dashLayout: schema.users.dashLayout }).from(schema.users).where(eq(schema.users.id, user.id)),
  ]);
  const cards = me?.dashLayout ? parseLayout(me.dashLayout) : parseLayout(null);
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const canOpen = can(perms, "case", "V");
  const ch = SOURCES.find((s) => s === sp.ch);
  const query = per.sl
    ? slicerQuery(per.sl, per.pickedBranches, { status })
    : new URLSearchParams([...(per.pickedBranches ? [["b", per.pickedBranches.join(",")]] : []), ["status", status]]).toString();
  const now = new Date();
  const open = rows.filter((r) => r.status === "open");
  const pastSla = open.filter((r) => r.resolveDueAt < now).length;
  const stages = list(dict, "enums.stage");
  // An open case sits in one of the first three stages; the fourth ("closed") is reached by completing it.
  const openStages = stages.slice(0, STAGE_CLOSED);
  const due = [...open].filter((r) => !ch || r.source === ch).sort((a, b) => a.resolveDueAt.getTime() - b.resolveDueAt.getTime()).slice(0, 15);
  const listed = status === "closed" ? rows : open;

  const chips: { n: number; label: string; cls: string }[] = [
    { n: open.length, label: t("dash.ongoing"), cls: "bg-white text-ink" },
    ...[...SEVERITIES].reverse().map((s) => ({
      n: open.filter((r) => r.severity === s).length,
      label: t(`enums.severity.${s}`),
      cls: { mild: "bg-mild-soft text-mild", hard: "bg-hard-soft text-hard", special: "bg-special-soft text-special" }[s],
    })),
    { n: pastSla, label: t("dash.pastSla"), cls: "bg-special text-white" },
  ];
  if (status !== "open") chips.push({ n: rows.filter((r) => r.status === "closed").length, label: t("dash.closed"), cls: "bg-ok-soft text-ok" });

  return (
    <>
      <PageHeader title={t("dash.title")} sub={t("dash.sub")} tools={<HeaderTools logButton />}>
        <PeriodSlicer
          year={per.sl?.year ?? null}
          months={per.sl?.months ?? []}
          years={[thisYear, thisYear - 1, thisYear - 2]}
          branches={branchList.map((b) => ({ id: b.id, name: b.name }))}
          branchIds={per.pickedBranches ?? []}
          allTimeLabel={t("dash.allTime")}
        />
        <AutoForm action="/dashboard" className="flex flex-wrap items-center gap-2.5">
          {per.sl ? <input type="hidden" name="y" value={per.sl.year} /> : null}
          {per.sl ? <input type="hidden" name="m" value={per.sl.allMonths ? "all" : per.sl.months.join(",")} /> : null}
          {per.pickedBranches ? <input type="hidden" name="b" value={per.pickedBranches.join(",")} /> : null}
          <select name="status" defaultValue={status} aria-label={t("common.status")} className={selectCls}>
            <option value="open">{t("enums.ongoing")}</option>
            <option value="closed">{t("enums.closed")}</option>
            <option value="all">{t("dash.allStatus")}</option>
          </select>
        </AutoForm>
        {can(user.role.permissions, "dash", "X") ? (
          <a href={`/api/export/complaints?${query}`} className={btnCls("outline")}>
            {t("common.exportAll")}
          </a>
        ) : null}
      </PageHeader>
      {!hasCards(perms, "dash") ? <NoCards text={t("common.noCards")} /> : null}

      {see("dashKpi") ? (
        <div className="flex flex-wrap gap-2.5">
          {chips.map((c) => (
            <span key={c.label} className={cn("inline-flex items-baseline gap-2 rounded-xl px-3.5 py-2 text-[13px] font-semibold", c.cls)}>
              <span className="text-lg font-extrabold">{c.n}</span>
              {c.label}
            </span>
          ))}
        </div>
      ) : null}

      {see("dashStuck") ? (
        <div className="flex flex-col gap-3">
          <span className="text-[13px] text-muted">{t("dash.stuckSub")}</span>
          <div className="grid gap-4 xl:grid-cols-3">
            {STUCK.map(({ severity, bar }) => {
              const rows = open.filter((r) => r.severity === severity);
              return (
                <Card key={severity} className="flex flex-col gap-3 !p-[18px]">
                  <h2 className="m-0 flex items-center gap-2 text-base font-extrabold">
                    <span className={cn("h-2.5 w-2.5 rounded-full", bar)} />
                    {t("dash.stuckSev", { sev: t(`enums.severity.${severity}`), n: rows.length })}
                  </h2>
                  <div className="grid grid-cols-4 gap-2 max-sm:gap-1">
                    {openStages.map((label, i) => {
                      const n = rows.filter((r) => r.stage === i).length;
                      const pct = rows.length ? Math.round((n / rows.length) * 100) : 0;
                      return (
                        <div key={label} className="flex min-w-0 flex-col gap-1.5">
                          <span className="truncate text-xs font-bold text-soft max-sm:text-[12px]" title={label}>
                            {label}
                          </span>
                          <span className="block h-2 overflow-hidden rounded-full bg-[#E4ECEE]">
                            <span className={cn("block h-full rounded-full", bar)} style={{ width: `${pct}%` }} />
                          </span>
                          <span className="text-sm font-extrabold">
                            {n} <span className="text-xs font-semibold text-muted">· {pct}%</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}

      {see("dashSource") ? (
        <DashCards
          key={JSON.stringify(cards)}
          cards={cards}
          canOpen={canOpen}
          rows={listed.map((r) => ({
            id: r.id,
            code: r.code!,
            date: fmtDate(r.createdAt, locale).replace(/ d{4}$/, ""),
            patient: r.patientName,
            summary: r.summary,
            source: r.source,
            category: r.category,
            severity: r.severity,
            branch: r.branchName,
            stage: r.status === "closed" ? t("enums.closed") : stages[r.stage],
            members: r.memberNames,
          }))}
        />
      ) : null}

      {see("dashDue") ? (
        <Card className="flex flex-col gap-3 overflow-hidden">
          <h2 className="m-0 text-base font-extrabold">{t("dash.dueTitle")}</h2>
          <div className="flex flex-wrap gap-2">
            {[undefined, ...SOURCES].map((s) => {
              const n = open.filter((r) => !s || r.source === s).length;
              const q = new URLSearchParams(query);
              if (s) q.set("ch", s);
              return (
                <Link
                  key={s ?? "all"}
                  href={`/dashboard?${q}`}
                  scroll={false}
                  className={cn("inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold sm:min-h-9", ch === s ? "bg-brand text-white" : "bg-chip text-soft")}
                >
                  {s ? t(`enums.source.${s}`) : t("dash.all")} <span className="font-extrabold">{n}</span>
                </Link>
              );
            })}
          </div>
          <div className="-mx-5 overflow-x-auto px-5">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  {["thComplaint", "thPatient", "thBranch", "thChannel", "thSev", "thStage", "thDue", "thOwner"].map((k) => (
                    <th key={k} className="border-b border-line px-2 py-2 font-bold">
                      {t(`dash.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(status === "closed" ? rows.filter((r) => !ch || r.source === ch).slice(0, 15) : due).map((r) => {
                  const sla = slaInfo(r, t, now);
                  return (
                    <tr key={r.id} className="border-b border-[#EEF4F5] last:border-0 hover:bg-[#F7FBFB]">
                      <td className="px-2 py-2.5">
                        {canOpen ? (
                          <Link href={`/complaints/${r.code}`} className="flex flex-col">
                            <span className="font-bold">{r.summary}</span>
                            <span className="text-xs text-muted">
                              {r.code} · {t(`enums.category.${r.category}`)}
                            </span>
                          </Link>
                        ) : (
                          <span className="flex flex-col">
                            <span className="font-bold">{r.summary}</span>
                            <span className="text-xs text-muted">{r.code}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2.5">{r.patientName}</td>
                      <td className="px-2 py-2.5">{r.branchName}</td>
                      <td className="px-2 py-2.5">{t(`enums.source.${r.source}`)}</td>
                      <td className="px-2 py-2.5">
                        <Pill tone={r.severity}>{t(`enums.severity.${r.severity}`)}</Pill>
                      </td>
                      <td className="px-2 py-2.5 text-soft">{r.status === "closed" ? t("enums.closed") : stages[r.stage]}</td>
                      <td className="px-2 py-2.5">
                        <Pill tone={SLA_TONE[sla.state]}>{sla.text}</Pill>
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        {r.ownerName ? (
                          <span className="inline-flex items-center gap-2">
                            <Avatar name={r.ownerName} size={28} />
                            {r.ownerName}
                          </span>
                        ) : (
                          <span className="text-muted">{t("dash.unassigned")}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 ? <p className="m-0 py-4 text-sm text-muted">{t("dash.empty")}</p> : null}
          </div>
        </Card>
      ) : null}
    </>
  );
}
