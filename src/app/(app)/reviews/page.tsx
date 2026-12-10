import Link from "next/link";
import { AutoForm } from "@/components/auto-form";
import { ShareBar } from "@/components/charts";
import { HeaderTools } from "@/components/header-tools";
import { Card, Kpi, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { jakartaDay } from "@/lib/domain";
import { monthLabel, pickMonth, recentMonths, shiftMonth } from "@/lib/period";
import { can } from "@/lib/rbac";
import { GOOD_PER_BAD, reviewStatus, type ReviewStatus } from "@/lib/reviews";
import { branchesForUser } from "@/server/queries";
import { reviewRows } from "@/server/reviews";
import { requirePermission } from "@/server/session";
import { AddReview, ReviewCard, ReviewImport, type ReviewItem } from "./reviews-client";

const selectCls = "h-11 rounded-full border border-line-strong bg-white px-4 text-sm";
const FILTERS = ["all", "noreply", "notrep", "case", "apr"] as const;

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("reviews");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const month = pickMonth(sp.month);
  const perms = user.role.permissions;
  const branchList = await branchesForUser(user);
  const branchId = branchList.some((b) => b.id === sp.branch) ? sp.branch : undefined;
  const ids = branchId ? [branchId] : branchList.map((b) => b.id);
  const stars = [1, 2, 3, 4, 5].includes(Number(sp.stars)) ? Number(sp.stars) : 0;
  const sf = FILTERS.find((f) => f === sp.sf) ?? "all";
  const [rows, prev] = await Promise.all([reviewRows(month, ids), reviewRows(shiftMonth(month, -1), ids)]);

  const statusOf = (r: (typeof rows)[number]): ReviewStatus => reviewStatus(r);
  const match = (r: (typeof rows)[number], k: (typeof FILTERS)[number]) =>
    k === "all" ||
    (k === "notrep" && r.unidentified && r.unidStatus === "not") ||
    (k === "noreply" && statusOf(r) === "noreply" && !(r.unidentified && r.unidStatus === "noowner")) ||
    statusOf(r) === k;
  const base = rows.filter((r) => !stars || r.rating === stars);
  const list = base.filter((r) => match(r, sf));

  const avg = (xs: typeof rows) => (xs.length ? xs.reduce((a, r) => a + r.rating, 0) / xs.length : null);
  const fmt1 = (n: number | null) => (n === null ? "—" : locale === "id" ? n.toFixed(1).replace(".", ",") : n.toFixed(1));
  const delta = (cur: number, before: number) => (before ? Math.round(((cur - before) / before) * 100) : null);
  const bad = rows.filter((r) => r.rating <= 3).length;
  const noReply = rows.filter((r) => statusOf(r) === "noreply").length;
  const kpis = [
    { label: t("reviews.k1"), value: `${fmt1(avg(rows))} ★`, d: null as number | null },
    { label: t("reviews.k2"), value: rows.length, d: delta(rows.length, prev.length) },
    { label: t("reviews.k3"), value: bad, d: delta(bad, prev.filter((r) => r.rating <= 3).length), tone: "danger" as const },
    { label: t("reviews.k4"), value: noReply, tone: "warn" as const, d: null },
  ];

  const target = branchList
    .filter((b) => ids.includes(b.id))
    .map((b) => {
      const mine = rows.filter((r) => r.branchId === b.id);
      const good = mine.filter((r) => r.rating >= 4).length;
      const badN = mine.filter((r) => r.rating <= 3).length;
      const goal = badN * GOOD_PER_BAD;
      return { id: b.id, name: b.name, rating: avg(mine), good, bad: badN, goal, remain: Math.max(0, goal - good), pct: goal ? Math.min(100, Math.round((good / goal) * 100)) : 100 };
    })
    .filter((r) => branchId || r.good + r.bad > 0)
    .sort((a, b) => b.remain - a.remain || a.name.localeCompare(b.name));
  const sum = {
    bad: target.reduce((a, r) => a + r.bad, 0),
    goal: target.reduce((a, r) => a + r.goal, 0),
    got: target.reduce((a, r) => a + Math.min(r.good, r.goal), 0),
    remain: target.reduce((a, r) => a + r.remain, 0),
    behind: target.filter((r) => r.remain > 0).length,
  };
  const q = (extra: Record<string, string | number | undefined>) =>
    "/reviews?" +
    new URLSearchParams(
      Object.entries({ month, branch: branchId, stars: stars || undefined, sf: sf === "all" ? undefined : sf, ...extra })
        .filter((e) => e[1] !== undefined && e[1] !== "" && e[1] !== 0)
        .map(([k, v]) => [k, String(v)]),
    ).toString();
  const canEdit = can(perms, "reviews", "E");
  const items: ReviewItem[] = list.map((r) => ({
    id: r.id,
    author: r.author,
    rating: r.rating,
    text: r.text,
    branch: r.branchName,
    when: fmtDate(r.reviewedAt, locale),
    reply: r.reply ?? "",
    replyWhen: r.repliedAt ? fmtDate(r.repliedAt, locale) : "",
    status: statusOf(r),
    complaintCode: r.complaintCode,
    ack: r.ackAt ? { rcp: r.ackRcp ?? "", mention: r.ackMention ?? "" } : null,
    unidentified: r.unidentified,
    unidStatus: r.unidStatus,
    mapsUrl: r.mapsUrl,
  }));

  return (
    <>
      <PageHeader title="Google Reviews" sub={t("reviews.sub")}>
        <AutoForm action="/reviews" className="flex flex-wrap items-center gap-2.5">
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
        </AutoForm>
        {can(perms, "reviews", "X") ? (
          <a href={`/api/export/reviews?month=${month}${branchId ? `&branch=${branchId}` : ""}`} className={btnCls("outline")}>
            {t("common.exportAll")}
          </a>
        ) : null}
        <HeaderTools />
      </PageHeader>
      <span className="-mt-2 text-[13px] text-muted">{t("reviews.fNote")}</span>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="flex flex-col gap-1.5">
            <Kpi value={k.value} label={k.label} tone={k.tone && Number(k.value) ? k.tone : undefined} />
            {k.d !== null ? (
              <span className="px-1 text-xs font-bold text-muted">
                {k.d > 0 ? "▲" : k.d < 0 ? "▼" : "•"} {Math.abs(k.d)}% {t("reviews.vsLast")}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-extrabold">{t("reviews.tgtTitle")}</h2>
          <span className="text-[13px] text-muted">{t("reviews.tgtRule", { n: GOOD_PER_BAD })}</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
          {[
            [t("reviews.tBad"), sum.bad, "bg-[#FFE4DE] text-[#8E1B1B]"],
            [t("reviews.tTarget"), sum.goal, "bg-[#F2F8F9] text-ink"],
            [t("reviews.tGot"), sum.got, "bg-ok-soft text-ok"],
            [t("reviews.tRemain"), sum.remain, "bg-warn-soft text-warn"],
            [t("reviews.tBehind"), `${sum.behind} / ${target.length}`, "bg-mild-soft text-mild"],
          ].map(([label, v, cls]) => (
            <div key={String(label)} className={cn("flex flex-col gap-1 rounded-xl px-4 py-3", String(cls))}>
              <span className="text-xs font-bold">{label}</span>
              <span className="text-2xl font-extrabold">{v}</span>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-2 py-2 font-bold">{t("common.branch")}</th>
                <th className="px-2 py-2 text-center font-bold">Rating</th>
                <th className="px-2 py-2 text-center font-bold">{t("reviews.cGood")}</th>
                <th className="px-2 py-2 text-center font-bold">{t("reviews.cBad")}</th>
                <th className="px-2 py-2 text-center font-bold">{t("reviews.cTarget")}</th>
                <th className="px-2 py-2 text-center font-bold">{t("reviews.cRemain")}</th>
                <th className="w-48 px-2 py-2 font-bold" />
              </tr>
            </thead>
            <tbody>
              {target.map((r) => (
                <tr key={r.id} className="border-b border-[#EEF4F5]">
                  <td className="px-2 py-2 font-bold">
                    <Link href={q({ branch: r.id })} className="hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-2 py-2 text-center">{fmt1(r.rating)}</td>
                  <td className="px-2 py-2 text-center">{r.good}</td>
                  <td className="px-2 py-2 text-center">{r.bad}</td>
                  <td className="px-2 py-2 text-center">{r.goal}</td>
                  <td className={cn("px-2 py-2 text-center font-extrabold", r.remain ? "bg-special-soft text-special" : "bg-ok-soft text-ok")}>{r.remain || "✓"}</td>
                  <td className="px-2 py-2">
                    <ShareBar pct={r.pct} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {can(perms, "reviews", "C") ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="m-0 text-base font-extrabold">{t("reviews.importTitle")}</h2>
                <span className="text-[13px] text-muted">{t("reviews.importHint")}</span>
              </div>
              <a href="/api/reviews/template" className={btnCls("ghost", "sm")}>
                {t("survey.template")}
              </a>
            </div>
            <ReviewImport />
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="m-0 text-base font-extrabold">{t("reviews.addTitle")}</h2>
            <AddReview branches={branchList.map((b) => ({ id: b.id, name: b.name }))} today={jakartaDay()} />
          </Card>
        </div>
      ) : null}

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 mr-2 text-base font-extrabold">{t("reviews.listTitle")}</h2>
          {[0, 5, 4, 3, 2, 1].map((n) => (
            <Link key={n} href={q({ stars: n || undefined })} className={cn("inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-xs font-bold sm:min-h-0", stars === n ? "bg-brand text-white" : "bg-chip text-soft")}>
              {n ? `${n} ★` : t("reviews.all")}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((k) => (
            <Link key={k} href={q({ sf: k === "all" ? undefined : k })} className={cn("inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-xs font-bold sm:min-h-0", sf === k ? "bg-brand text-white" : "bg-chip text-soft")}>
              {t(`reviews.sf.${k}`)} · {base.filter((r) => match(r, k)).length}
            </Link>
          ))}
        </div>
        {items.length ? (
          <div className="flex flex-col gap-3">
            {items.map((r) => (
              <ReviewCard key={r.id} item={r} canEdit={canEdit} canRaise={canEdit && can(perms, "log", "C")} />
            ))}
          </div>
        ) : (
          <p className="m-0 text-sm text-muted">{t("reviews.empty")}</p>
        )}
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="m-0 text-base font-extrabold">{t("reviews.rulesTitle")}</h2>
        <ul className="m-0 flex flex-col gap-1.5 pl-5 text-[13px] text-soft">
          {[1, 2, 3, 4].map((i) => (
            <li key={i}>{t(`reviews.rule${i}`)}</li>
          ))}
        </ul>
      </Card>
    </>
  );
}
