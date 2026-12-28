import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { DateFilter } from "@/components/date-filter";
import { FilterBar } from "@/components/filter-bar";
import { BranchFilter } from "@/components/report-filters";
import { Card, Kpi, PageHeader, btnCls, cn, NoCards } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { dayKey, insightParams, insightWindow, previousWindow } from "@/lib/period";
import { can, canSyncReviews, hasCards, type ModuleKey } from "@/lib/rbac";
import { GOOD_PER_BAD, replyOpen, replyState, reviewStatus, type ReviewStatus } from "@/lib/reviews";
import { queryOf, readBranches } from "@/lib/branch-filter";
import { branchesForUser } from "@/server/queries";
import { reviewRows } from "@/server/reviews";
import { syncStatus } from "@/server/review-sync";
import { mostMentioned } from "@/server/surveys";
import { requirePermission } from "@/server/session";
import { InputMenu, MonitoringTable, ReviewCard, ReviewSearch, type ReviewItem } from "./reviews-client";
import { ReviewSyncBar } from "./sync-bar";

const FILTERS = ["all", "noreply", "unsent", "notrep", "case", "apr"] as const;

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("reviews");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const perms = user.role.permissions;
  const see = (card: ModuleKey) => can(perms, card, "V");
  const branchList = await branchesForUser(user);
  const allIds = branchList.map((b) => b.id);
  const today = dayKey(new Date());
  const win = insightWindow(sp, today);
  const { ids, picked } = readBranches(sp, allIds);
  const stars = [1, 2, 3, 4, 5].includes(Number(sp.stars)) ? Number(sp.stars) : 0;
  const sf = FILTERS.find((f) => f === sp.sf) ?? "all";
  const needle = (sp.q ?? "").trim().slice(0, 100).toLowerCase();
  // "vs previous period" only when no days are left out and there is a period before it.
  const before = win.per === "all" || win.exDays.length || win.exMonths.length ? null : { ...win, ...previousWindow(win) };
  const [rows, prev, mentions, templates, gbp, sync] = await Promise.all([
    reviewRows(win, ids),
    before ? reviewRows(before, ids) : Promise.resolve(null),
    mostMentioned(win, ids, 10),
    db
      .select({ id: schema.kbArticles.id, title: schema.kbArticles.title, body: schema.kbArticles.body })
      .from(schema.kbArticles)
      .where(eq(schema.kbArticles.category, "tpl"))
      .orderBy(asc(schema.kbArticles.title)),
    db
      .select({ id: schema.branches.id, count: schema.branches.gbpReviewCount, rating: schema.branches.gbpRating, at: schema.branches.gbpUpdatedAt })
      .from(schema.branches)
      .where(and(eq(schema.branches.active, true))),
    syncStatus(),
  ]);

  const statusOf = (r: (typeof rows)[number]): ReviewStatus => reviewStatus(r);
  const match = (r: (typeof rows)[number], k: (typeof FILTERS)[number]) =>
    k === "all" || (k === "notrep" && r.unidentified && r.unidStatus === "not") || (k === "unsent" && replyOpen(r)) || statusOf(r) === k;
  const searched = needle ? rows.filter((r) => [r.author, r.text, r.reply ?? "", r.branchName, r.ackMention ?? ""].some((x) => x.toLowerCase().includes(needle))) : rows;
  const base = searched.filter((r) => !stars || r.rating === stars);
  const list = base.filter((r) => match(r, sf));

  const avg = (xs: typeof rows) => (xs.length ? xs.reduce((a, r) => a + r.rating, 0) / xs.length : null);
  const fmt1 = (n: number | null) => (n === null ? "—" : locale === "id" ? n.toFixed(1).replace(".", ",") : n.toFixed(1));
  const delta = (cur: number, before: number | undefined) => (before ? ((cur - before) / before) * 100 : before === 0 && cur ? 100 : null);
  const bad = rows.filter((r) => r.rating <= 3).length;
  const noReply = rows.filter((r) => statusOf(r) === "noreply").length;
  const vs = win.keys.length === 1 && before?.from.endsWith("-01") ? t("reviews.vsLast") : t("reviews.vsPrevPeriod");
  const kpis = [
    { label: t("reviews.k1"), value: `${fmt1(avg(rows))} ★`, d: prev ? (avg(prev) ? (((avg(rows) ?? 0) - avg(prev)!) / avg(prev)!) * 100 : null) : null, good: "up" as const },
    { label: t("reviews.k2"), value: rows.length, d: prev ? delta(rows.length, prev.length) : null, good: "up" as const },
    { label: t("reviews.k3"), value: bad, d: prev ? delta(bad, prev.filter((r) => r.rating <= 3).length) : null, tone: "danger" as const, good: "down" as const },
    { label: t("reviews.k4"), value: noReply, tone: "warn" as const, d: prev ? delta(noReply, prev.filter((r) => statusOf(r) === "noreply").length) : null, good: "down" as const },
  ];

  const targetOf = (src: typeof rows) =>
    branchList
      .filter((b) => ids.includes(b.id))
      .map((b) => {
        const mine = src.filter((r) => r.branchId === b.id);
        const good = mine.filter((r) => r.rating >= 4).length;
        const goal = mine.filter((r) => r.rating <= 3).length * GOOD_PER_BAD;
        return { bad: goal / GOOD_PER_BAD, goal, got: Math.min(good, goal), remain: Math.max(0, goal - good) };
      });
  const sumOf = (xs: ReturnType<typeof targetOf>) => ({
    bad: xs.reduce((a, r) => a + r.bad, 0),
    goal: xs.reduce((a, r) => a + r.goal, 0),
    got: xs.reduce((a, r) => a + r.got, 0),
    remain: xs.reduce((a, r) => a + r.remain, 0),
    behind: xs.filter((r) => r.remain > 0).length,
  });
  const prevSum = prev ? sumOf(targetOf(prev)) : null;
  const target = branchList
    .filter((b) => ids.includes(b.id))
    .map((b) => {
      const mine = rows.filter((r) => r.branchId === b.id);
      const good = mine.filter((r) => r.rating >= 4).length;
      const badN = mine.filter((r) => r.rating <= 3).length;
      const goal = badN * GOOD_PER_BAD;
      const g = gbp.find((x) => x.id === b.id);
      return {
        id: b.id,
        name: b.name,
        rating: avg(mine),
        gbpCount: g?.count ?? null,
        gbpRating: g?.rating ?? null,
        good,
        bad: badN,
        goal,
        remain: Math.max(0, goal - good),
        pct: goal ? Math.min(100, Math.round((good / goal) * 100)) : 100,
      };
    })
    .sort((a, b) => b.remain - a.remain || b.bad - a.bad || a.name.localeCompare(b.name));
  const gbpAt = gbp.map((g) => g.at).filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
  const sum = sumOf(target.map((r) => ({ bad: r.bad, goal: r.goal, got: Math.min(r.good, r.goal), remain: r.remain })));
  const q = (extra: Record<string, string | number | undefined>) =>
    "/reviews?" + queryOf({ ...insightParams(win), b: picked?.join(","), stars, sf: sf === "all" ? undefined : sf, q: needle, ...extra });
  const exportQs = queryOf({ ...insightParams(win), b: picked?.join(",") });
  const canEdit = can(perms, "reviewsList", "E");
  const canExport = can(perms, "reviewsList", "X");
  // The list grows 50 cards at a time, so a month with hundreds of reviews stays light.
  const PAGE = 50;
  const page = Math.min(100, Math.max(1, Math.floor(Number(sp.page) || 1)));
  const items: ReviewItem[] = list.slice(0, page * PAGE).map((r) => ({
    id: r.id,
    author: r.author,
    rating: r.rating,
    text: r.text,
    branch: r.branchName,
    when: fmtDate(r.reviewedAt, locale),
    reply: r.reply ?? "",
    replyWhen: r.repliedAt ? fmtDate(r.repliedAt, locale) : "",
    replyState: replyState(r),
    onGoogle: sync.connected && Boolean(r.gbpLocation),
    status: statusOf(r),
    complaintCode: r.complaintCode,
    ack: r.ackAt ? { mention: r.ackMention ?? "", role: (r.ackRole as "staff" | "doctor" | null) ?? null, rcp: r.ackRcp ?? "" } : null,
    unidentified: r.unidentified,
    unidStatus: r.unidStatus,
    mapsUrl: r.mapsUrl,
  }));

  return (
    <>
      <PageHeader title="Google Reviews" sub={t("reviews.sub")} tools={<HeaderTools />} />
      {!hasCards(perms, "reviews") ? <NoCards text={t("common.noCards")} /> : null}

      <FilterBar
        hint={t("reviews.fNote")}
        resetHref={win.per !== "month" || win.exDays.length || win.exMonths.length || picked ? "/reviews" : undefined}
        actions={
          <>
            {can(perms, "reviews", "C") ? <InputMenu /> : null}
            {canExport ? (
              <a href={`/api/export/reviews?${exportQs}`} className={btnCls("outline")}>
                {t("common.exportAll")}
              </a>
            ) : null}
          </>
        }
      >
        <DateFilter win={win} today={today} />
        <BranchFilter value={picked ?? []} options={branchList.map((b) => ({ value: b.id, label: b.name }))} />
      </FilterBar>
      {sync.connected ? <ReviewSyncBar status={sync} canSync={canSyncReviews(perms)} canManage={can(perms, "integGbp", "V")} /> : null}

      {see("reviewsKpi") ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((k) => (
            <Kpi key={k.label} value={k.value} label={k.label} tone={k.tone && Number(k.value) ? k.tone : undefined} delta={k.d} deltaText={vs} goodWhen={k.good} />
          ))}
        </div>
      ) : null}

      {see("reviewsTarget") ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="m-0 text-base font-extrabold">{t("reviews.tgtTitle")}</h2>
              <span className="text-[13px] text-muted">{t("reviews.tgtRule", { n: GOOD_PER_BAD })}</span>
            </div>
            {can(perms, "reviewsTarget", "X") ? (
              <a href={`/api/export/reviews?${exportQs}&kind=target`} className={btnCls("outline", "sm")}>
                ⤓ Export
              </a>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
            {(
              [
                [t("reviews.tBad"), sum.bad, "bg-[#FFE4DE] text-[#8E1B1B]", "bad", "down"],
                [t("reviews.tTarget"), sum.goal, "bg-[#F2F8F9] text-ink", "goal", "down"],
                [t("reviews.tGot"), sum.got, "bg-ok-soft text-ok", "got", "up"],
                [t("reviews.tRemain"), sum.remain, "bg-warn-soft text-warn", "remain", "down"],
                [t("reviews.tBehind"), `${sum.behind} / ${target.length}`, "bg-mild-soft text-mild", "behind", "down"],
              ] as const
            ).map(([label, v, cls, key, goodWhen]) => {
              const d = prevSum ? delta(sum[key], prevSum[key]) : null;
              const good = d === null || d === 0 ? null : (d > 0) === (goodWhen === "up");
              return (
                <div key={label} className={cn("flex flex-col gap-1 rounded-xl px-4 py-3", cls)}>
                  <span className="text-xs font-bold">{label}</span>
                  <span className="text-2xl font-extrabold">{v}</span>
                  {d !== null ? (
                    <span className={cn("self-start rounded-full bg-white/80 px-2 py-0.5 text-xs font-bold", good === null ? "text-soft" : good ? "text-ok" : "text-special")}>
                      {d > 0 ? "▲" : d < 0 ? "▼" : "•"} {Math.abs(Math.round(d))}% {vs}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          <MonitoringTable
            rows={target.map((r) => ({ ...r, ratingText: fmt1(r.rating), gbpText: r.gbpCount === null ? "—" : r.gbpCount.toLocaleString(locale === "id" ? "id-ID" : "en-US"), gbpRatingText: r.gbpRating === null ? "" : fmt1(r.gbpRating) }))}
            linkBase={q({})}
            gbpNote={gbpAt ? t("reviews.gbpAt", { date: fmtDate(gbpAt, locale, true) }) : t("reviews.gbpNone")}
          />
        </Card>
      ) : null}

      {see("reviewsList") || see("reviewsMention") ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          {see("reviewsList") ? (
            <Card className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="m-0 mr-2 text-base font-extrabold">{t("reviews.listTitle")}</h2>
                {[0, 5, 4, 3, 2, 1].map((n) => (
                  <Link key={n} href={q({ stars: n || undefined })} className={cn("inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-xs font-bold sm:min-h-0", stars === n ? "bg-brand text-white" : "bg-chip text-soft")}>
                    {n ? `${n} ★` : t("reviews.all")}
                  </Link>
                ))}
                {canExport ? (
                  <a href={`/api/export/reviews?${exportQs}${stars ? `&stars=${stars}` : ""}${needle ? `&q=${encodeURIComponent(needle)}` : ""}`} className={btnCls("outline", "sm") + " ml-auto"}>
                    ⤓ Export
                  </a>
                ) : null}
              </div>
              <ReviewSearch value={needle} />
              <div className="flex flex-wrap gap-2">
                {FILTERS.filter((k) => k !== "unsent" || sf === k || base.some(replyOpen)).map((k) => (
                  <Link key={k} href={q({ sf: k === "all" ? undefined : k })} className={cn("inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-xs font-bold sm:min-h-0", sf === k ? "bg-brand text-white" : "bg-chip text-soft")}>
                    {t(`reviews.sf.${k}`)} · {base.filter((r) => match(r, k)).length}
                  </Link>
                ))}
              </div>
              {items.length ? (
                <div className="flex flex-col gap-3">
                  {items.map((r) => (
                    <ReviewCard key={r.id} item={r} canEdit={canEdit} canRaise={canEdit && can(perms, "log", "C")} templates={templates} />
                  ))}
                </div>
              ) : (
                <p className="m-0 text-sm text-muted">{t("reviews.empty")}</p>
              )}
              {items.length < list.length ? (
                <Link href={q({ page: page + 1 })} scroll={false} className={btnCls("outline", "sm") + " self-center"}>
                  {t("common.loadMore", { n: Math.min(PAGE, list.length - items.length) })} · {items.length}/{list.length}
                </Link>
              ) : null}
            </Card>
          ) : null}

          {see("reviewsMention") ? (
            <Card className="flex flex-col gap-3 self-start">
              <div className="flex flex-col gap-1">
                <h2 className="m-0 text-base font-extrabold">Most Mentioned Name</h2>
                <span className="text-[13px] text-muted">{t("survey.mmHint")}</span>
              </div>
              {mentions.length ? (
                <ol className="m-0 flex list-none flex-col gap-2 p-0">
                  {mentions.map((m, i) => (
                    <li key={m.name} className="flex items-center gap-2.5 text-[13px]">
                      <span className={cn("flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-extrabold", i === 0 ? "bg-[#F2B630] text-[#3A2A00]" : "bg-chip text-soft")}>{i + 1}</span>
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
