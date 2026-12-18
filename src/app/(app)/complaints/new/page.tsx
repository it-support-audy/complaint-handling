import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { awayReason } from "@/lib/domain";
import { can } from "@/lib/rbac";
import { getEmergency, onLeaveIds } from "@/server/away";
import { activeUsers, branchesForUser } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { raiseDraft } from "@/server/raise-draft";
import { LogForm } from "./log-form";

export default async function NewComplaintPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("log", "C");
  const { t } = await getI18n();
  const sp = await searchParams;
  const [branches, people, leave, urgent, draft] = await Promise.all([branchesForUser(user, true), activeUsers(), onLeaveIds(), getEmergency(), raiseDraft(user, sp.from)]);
  return (
    <>
      <PageHeader title={t("log.title")} sub={t("log.sub")}>
        <HeaderTools />
      </PageHeader>
      <LogForm
        meId={user.id}
        urgent={urgent ? t("away.urgent", urgent) : ""}
        draft={draft}
        canOpenCase={can(user.role.permissions, "case", "V")}
        branches={branches.map((b) => ({ id: b.id, name: b.name }))}
        people={people.map((p) => ({ id: p.id, name: p.name, roleName: p.roleName, away: awayReason({ ...p, onLeave: leave.has(p.id) }) }))}
      />
    </>
  );
}
