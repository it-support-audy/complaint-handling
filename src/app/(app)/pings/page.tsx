import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools, loadNotifications, toBellItems } from "@/components/header-tools";
import { PingButton } from "@/components/ping-dialog";
import { Avatar, Card, PageHeader, btnCls, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { markNotificationsReadAction } from "@/server/actions/app";
import { gchatEnabled } from "@/server/gchat";
import { requireUser } from "@/server/session";

const STEP = 50;
const MAX = 500;

/** "View all Pings": every notification for the user, and the pings they sent. */
export default async function PingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const tab = sp.tab === "sent" ? "sent" : "inbox";
  const n = Math.min(MAX, Math.max(STEP, Number(sp.n) || STEP));
  const more = (count: number) => (count > n && n < MAX ? `/pings?${new URLSearchParams({ ...(tab === "sent" ? { tab } : {}), n: String(n + STEP) })}` : null);

  const { notifications, users, complaints } = schema;
  let body: React.ReactNode;
  let next: string | null = null;
  if (tab === "inbox") {
    const rows = await loadNotifications(user.id, n + 1);
    next = more(rows.length);
    const items = toBellItems(rows.slice(0, n), t, locale);
    const unread = items.some((i) => i.unread);
    body = (
      <>
        {unread ? (
          <form action={markNotificationsReadAction} className="flex justify-end">
            <button type="submit" className="cursor-pointer text-[13px] font-semibold text-brand-dark">
              {t("common.markAllRead")}
            </button>
          </form>
        ) : null}
        {items.length === 0 ? <p className="m-0 text-sm text-muted">{t("common.noNotifications")}</p> : null}
        {items.map((i) => {
          const inner = (
            <>
              <span className={cn("mt-[5px] h-2.5 w-2.5 flex-none rounded-full", i.unread ? "bg-[#D93A22]" : "bg-line-strong")} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn("text-sm", i.unread ? "font-bold" : "font-semibold")}>{i.text}</span>
                <span className="text-[13px] break-words text-muted">{i.meta}</span>
              </span>
            </>
          );
          return i.href === "#" || i.href === "/pings" ? (
            <div key={i.id} className="flex gap-3 rounded-xl p-3">
              {inner}
            </div>
          ) : (
            <Link key={i.id} href={i.href} className="flex gap-3 rounded-xl p-3 hover:bg-chip">
              {inner}
            </Link>
          );
        })}
      </>
    );
  } else {
    const rows = await db
      .select({
        id: notifications.id,
        kind: notifications.kind,
        note: notifications.note,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
        to: users.name,
        code: complaints.code,
        summary: complaints.summary,
      })
      .from(notifications)
      .innerJoin(users, eq(users.id, notifications.userId))
      .leftJoin(complaints, eq(complaints.id, notifications.complaintId))
      .where(and(eq(notifications.actorId, user.id), inArray(notifications.kind, ["ping", "callout"])))
      .orderBy(desc(notifications.createdAt))
      .limit(n + 1);
    next = more(rows.length);
    body = (
      <>
        {rows.length === 0 ? <p className="m-0 text-sm text-muted">{t("ping.noneSent")}</p> : null}
        {rows.slice(0, n).map((r) => (
          <div key={r.id} className="flex gap-3 rounded-xl p-3">
            <Avatar name={r.to} size={32} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">
                {t("ping.to", { name: r.to })}
                {r.kind === "callout" ? <span className="ml-2 text-xs font-semibold text-warn">{t("ping.invited")}</span> : null}
              </span>
              {r.note ? <span className="text-sm break-words whitespace-pre-line text-soft">“{r.note}”</span> : null}
              <span className="text-[13px] text-muted">
                {r.code ? (
                  <>
                    <Link href={`/complaints/${r.code}`} className="font-semibold text-brand-dark hover:underline">
                      {r.code}
                    </Link>
                    {` · ${r.summary} · `}
                  </>
                ) : null}
                {fmtDate(r.createdAt, locale, true)} · {r.readAt ? t("ping.seen") : t("ping.unseen")}
              </span>
            </span>
          </div>
        ))}
      </>
    );
  }

  const tabCls = (on: boolean) =>
    cn("inline-flex min-h-11 items-center rounded-full px-4 text-sm font-bold sm:min-h-[38px]", on ? "bg-brand text-white" : "bg-white text-soft border border-line-strong");
  return (
    <>
      <PageHeader
        title={t("ping.pageTitle")}
        sub={t("ping.pageSub")}
        tools={
          <>
            <PingButton />
            <HeaderTools />
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/pings" className={tabCls(tab === "inbox")} aria-current={tab === "inbox" ? "page" : undefined}>
          {t("ping.inbox")}
        </Link>
        <Link href="/pings?tab=sent" className={tabCls(tab === "sent")} aria-current={tab === "sent" ? "page" : undefined}>
          {t("ping.sent")}
        </Link>
        <span className="text-[13px] text-muted">{(await gchatEnabled()) ? t("ping.gchatOn") : t("ping.gchatOff")}</span>
      </div>
      <Card className="flex flex-col gap-1">
        {body}
        {next ? (
          <Link href={next} className={cn(btnCls("outline", "sm"), "self-center")}>
            {t("common.loadMore", { n: STEP })}
          </Link>
        ) : null}
      </Card>
    </>
  );
}
