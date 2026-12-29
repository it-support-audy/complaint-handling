import type { ReactNode } from "react";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { IdleLogout } from "@/components/idle-logout";
import { Sidebar } from "@/components/sidebar";
import { getI18n } from "@/i18n/server";
import { requireUser } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const { t } = await getI18n();
  const { complaints, complaintMembers } = schema;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(complaintMembers)
    .innerJoin(complaints, eq(complaints.id, complaintMembers.complaintId))
    .where(and(eq(complaintMembers.userId, user.id), eq(complaints.status, "open"), eq(complaintMembers.pending, false)));
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <IdleLogout />
      <Sidebar user={user} t={t} openCount={n} />
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-4 pt-5 pb-10 sm:px-8 sm:pt-7 sm:pb-12">{children}</main>
    </div>
  );
}
