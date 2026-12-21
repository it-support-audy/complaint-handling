import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { can } from "@/lib/rbac";
import { requireUser } from "@/server/session";
import { LangToggle, NotificationsBell, type BellItem } from "./header-client";
import { btnCls } from "./ui";

export async function loadNotifications(userId: string, limit = 12) {
  return db.query.notifications.findMany({
    where: eq(schema.notifications.userId, userId),
    orderBy: desc(schema.notifications.createdAt),
    limit,
    with: { actor: { columns: { name: true } }, complaint: { columns: { code: true, summary: true } } },
  });
}

type NotifRow = Awaited<ReturnType<typeof loadNotifications>>[number];

/** Text, details and link of each notification, shared by the Pings popover and the Pings page. */
export function toBellItems(rows: NotifRow[], t: Awaited<ReturnType<typeof getI18n>>["t"], locale: Awaited<ReturnType<typeof getI18n>>["locale"]): BellItem[] {
  return rows.map((n) => ({
    id: n.id,
    text: n.kind === "sla" ? t(`enums.notifSla.${n.note}`) : t(`enums.notif.${n.kind}`, { name: n.actor?.name ?? t("case.system") }),
    meta: [
      n.complaint?.code,
      (n.kind === "ping" || n.kind === "callout") && n.note ? `“${n.note}”` : (n.complaint?.summary ?? (n.kind === "report" ? n.note : null)),
      fmtDate(n.createdAt, locale, true),
    ]
      .filter(Boolean)
      .join(" · "),
    href: n.complaint?.code ? `/complaints/${n.complaint.code}` : n.kind === "report" ? "/raport" : n.kind === "ping" ? "/pings" : "#",
    unread: !n.readAt,
  }));
}

/** Top-right of every page: Pings and language always come last, so they sit at the same spot everywhere. */
export async function HeaderTools({ logButton = false }: { logButton?: boolean }) {
  const user = await requireUser();
  const { t, locale } = await getI18n();
  const items = toBellItems(await loadNotifications(user.id), t, locale);
  return (
    <>
      {logButton && can(user.role.permissions, "log", "C") ? (
        <Link href="/complaints/new" className={btnCls("primary")}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {t("nav.log")}
        </Link>
      ) : null}
      <div className="flex items-center gap-2.5">
        <NotificationsBell items={items} />
        <LangToggle locale={locale} />
      </div>
    </>
  );
}
