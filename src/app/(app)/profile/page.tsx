import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { Avatar, Card, PageHeader, Pill, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate, list } from "@/i18n/shared";
import { PATREL_OFF, awayReason, jakartaDay, jakartaWeekday } from "@/lib/domain";
import { dayStart } from "@/lib/period";
import { can } from "@/lib/rbac";
import { getEmergency, onLeaveIds } from "@/server/away";
import { requireUser } from "@/server/session";
import { EmergencyForm, LeaveForm, LeaveDelete, PasswordForm, WeeklyOff } from "./profile-client";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ pw?: string }> }) {
  const { pw } = await searchParams;
  const user = await requireUser();
  const { t, locale, dict } = await getI18n();
  const { users, userLeaves, branches, userBranches, roles } = schema;
  const today = jakartaDay();
  const wd = jakartaWeekday();
  const weekStart = new Date(dayStart(today).getTime() - wd * 86_400_000 + 43_200_000);
  const ws = jakartaDay(weekStart);
  const we = jakartaDay(new Date(weekStart.getTime() + 6 * 86_400_000));
  const [[me], myBranches, leaves, leave, urgent, weekLeaves, others] = await Promise.all([
    db.select().from(users).where(eq(users.id, user.id)),
    db.select({ name: branches.name }).from(userBranches).innerJoin(branches, eq(branches.id, userBranches.branchId)).where(eq(userBranches.userId, user.id)).orderBy(asc(branches.name)),
    db.select().from(userLeaves).where(and(eq(userLeaves.userId, user.id), gte(userLeaves.toDate, today))).orderBy(asc(userLeaves.fromDate)),
    onLeaveIds(),
    getEmergency(),
    db
      .select({ name: users.name, role: roles.name, from: userLeaves.fromDate, to: userLeaves.toDate, reason: userLeaves.reason })
      .from(userLeaves)
      .innerJoin(users, eq(users.id, userLeaves.userId))
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(lte(userLeaves.fromDate, we), gte(userLeaves.toDate, ws), eq(users.active, true)))
      .orderBy(asc(userLeaves.fromDate)),
    db
      .select({ name: users.name, role: roles.name, team: users.team, weeklyOff: users.weeklyOff, leaveUntil: users.leaveUntil })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(eq(users.active, true))
      .orderBy(asc(users.name)),
  ]);
  const isPatrel = me.team === "patrel";
  const status = awayReason({ ...me, onLeave: leave.has(me.id) });
  const days = list(dict, "profile.days");
  const offToday = others.filter((o) => o.team !== "patrel" && o.weeklyOff.includes(wd));
  // Leave set by the admin in Users ("on leave until").
  const adminLeave = others.filter((o) => o.leaveUntil && o.leaveUntil >= today && !weekLeaves.some((l) => l.name === o.name));
  const range = (a: string, b: string) => (a === b ? fmtDate(a, locale) : `${fmtDate(a, locale)} – ${fmtDate(b, locale)}`);
  return (
    <>
      <PageHeader title={t("profile.title")} sub={t("profile.sub")} tools={<HeaderTools />} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-center gap-4">
            <Avatar name={me.name} size={56} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-lg font-extrabold">{me.name}</span>
              <span className="text-[13px] text-muted">
                {me.email} · {user.role.name}
              </span>
              <span className="text-[13px] text-muted">
                {t("profile.team")}: {t(`enums.team.${me.team}`)}
                {myBranches.length ? ` · ${myBranches.map((b) => b.name).join(", ")}` : ""} · {t("profile.teamBy")}
              </span>
            </div>
            <Pill tone={status ? "warn" : "ok"}>{status ? t(`profile.status.${status}`) : t("profile.onDuty")}</Pill>
          </Card>

          <Card className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("profile.weekly")}</h2>
              <span className="text-[13px] text-muted">{isPatrel ? t("profile.autoPatrel") : t("profile.autoBranch")}</span>
            </div>
            <WeeklyOff days={days} value={me.weeklyOff} locked={isPatrel ? PATREL_OFF : []} />
          </Card>

          <Card className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("profile.leave")}</h2>
              <span className="text-[13px] text-muted">{t("profile.leaveHint")}</span>
            </div>
            <LeaveForm today={today} />
            {leaves.length ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {leaves.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 rounded-xl bg-chip px-3 py-2 text-[13px]">
                    <span className="font-bold">{range(l.fromDate, l.toDate)}</span>
                    <span className="text-muted">· {t(`profile.reasons.${l.reason}`)}</span>
                    <LeaveDelete id={l.id} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-sm text-muted">{t("profile.noLeave")}</p>
            )}
            {me.leaveUntil && me.leaveUntil >= today ? <span className="text-xs text-muted">{t("profile.adminLeave", { date: fmtDate(me.leaveUntil, locale) })}</span> : null}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("profile.pwTitle")}</h2>
            <PasswordForm key={pw} saved={Boolean(pw)} />
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("profile.previewTitle")}</h2>
            <span className="text-[13px] text-muted">{t("profile.previewHint")}</span>
            <div className="rounded-xl bg-warn-soft px-3.5 py-2.5 text-[13px] font-semibold text-warn">
              ⚠ {t("away.warn")}
              {urgent ? ` ${t("away.urgent", urgent)}` : ""}
            </div>
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("profile.urgTitle")}</h2>
            <span className="text-[13px] text-muted">{t("profile.urgHint")}</span>
            {can(user.role.permissions, "perf", "E") ? (
              <EmergencyForm name={urgent?.name ?? ""} wa={urgent?.wa ?? ""} />
            ) : (
              <span className="text-sm font-bold">{urgent ? `${urgent.name} · ${urgent.wa}` : "—"}</span>
            )}
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="m-0 text-base font-extrabold">{t("profile.teamOff")}</h2>
            <span className="text-xs text-muted">{t("profile.patrelWeekend")}</span>
            {weekLeaves.length || offToday.length || adminLeave.length ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {weekLeaves.map((l, i) => (
                  <li key={`l${i}`} className="flex items-center gap-2 text-[13px]">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-bold">{l.name}</span>
                      <span className="text-xs text-muted">{l.role}</span>
                    </span>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", l.from <= today && l.to >= today ? "bg-warn-soft text-warn" : "bg-chip text-soft")}>
                      {range(l.from, l.to)}
                    </span>
                  </li>
                ))}
                {adminLeave.map((o) => (
                  <li key={`a${o.name}`} className="flex items-center gap-2 text-[13px]">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-bold">{o.name}</span>
                      <span className="text-xs text-muted">{o.role}</span>
                    </span>
                    <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-bold text-warn">{t("profile.until", { date: fmtDate(o.leaveUntil!, locale) })}</span>
                  </li>
                ))}
                {offToday.map((o) => (
                  <li key={`o${o.name}`} className="flex items-center gap-2 text-[13px]">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-bold">{o.name}</span>
                      <span className="text-xs text-muted">{o.role}</span>
                    </span>
                    <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-bold text-warn">{t("profile.offToday")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-sm text-muted">{t("profile.allOnDuty")}</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
