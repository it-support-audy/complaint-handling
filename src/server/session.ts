import { cache } from "react";
import { redirect } from "next/navigation";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { auth } from "@/auth";
import { db, schema } from "@/db";
import { can, type Action, type DataView, type DataViewModule, type ModuleKey, type Permissions } from "@/lib/rbac";
import type { Scope, Team } from "@/lib/domain";
import { sessionStamp } from "./session-stamp";

const { users, complaints, complaintMembers, branches, appSettings } = schema;

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  team: Team;
  areaId: string | null;
  branchIds: string[];
  role: { id: string; key: string; name: string; scope: Scope; permissions: Permissions; autoJoin: boolean; dataView: DataView };
  /** True when this user only sees open complaints they are in (company policy, minus exempt roles). */
  openOnlyAssigned: boolean;
};

/** Company-wide switch: open complaints are only visible to the people assigned to them. */
export const getOpenOnlyAssigned = cache(async () => {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "openOnlyAssigned"));
  return row ? row.value === true : true;
});

/** Reads the session and re-loads the user, so role changes, deactivation and a new password apply at once. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  // Both reads in parallel: on Neon every query is a network round trip.
  const [row, policy] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, id),
      with: { role: true, branches: true },
    }),
    getOpenOnlyAssigned(),
  ]);
  if (!row || !row.active || session.user?.stamp !== sessionStamp(row.passwordHash)) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    team: row.team,
    areaId: row.areaId,
    branchIds: row.branches.map((b) => b.branchId),
    role: {
      id: row.role.id,
      key: row.role.key,
      name: row.role.name,
      scope: row.role.scope,
      permissions: row.role.permissions as Permissions,
      autoJoin: row.role.autoJoin,
      dataView: row.role.dataView as DataView,
    },
    openOnlyAssigned: policy && !row.role.seesAllOpen,
  };
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** For pages: sends users without the permission back to their home page. */
export async function requirePermission(mod: ModuleKey, action: Action = "V"): Promise<CurrentUser> {
  const user = await requireUser();
  if (!can(user.role.permissions, mod, action)) redirect("/");
  return user;
}

export class ForbiddenError extends Error {
  constructor() {
    super("forbidden");
  }
}

/** For server actions: throws when the caller is signed out or lacks the permission. */
export async function actionUser(mod: ModuleKey, action: Action): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, mod, action)) throw new ForbiddenError();
  return user;
}

/** Cases the user created, owns or is in (including a call out they have not answered yet). */
export function involvedIn(user: CurrentUser): SQL {
  return or(
    eq(complaints.createdById, user.id),
    eq(complaints.ownerId, user.id),
    sql`exists (select 1 from ${complaintMembers} where ${complaintMembers.complaintId} = ${complaints.id} and ${complaintMembers.userId} = ${user.id})`,
  )!;
}

/**
 * Row filter for the complaints a user may see on a menu. Returns undefined when nothing is hidden.
 *  - Cases the user is involved in are always visible.
 *  - "Data shown = own" (or data scope "own") stops there.
 *  - Otherwise everything inside the role's data scope is added, except that open cases
 *    stay hidden while the "only visible to the assigned person" policy applies to the user.
 */
export function visibleComplaints(user: CurrentUser, mod: DataViewModule): SQL | undefined {
  const involved = involvedIn(user);
  const scope = user.role.scope;
  if (scope === "own" || user.role.dataView[mod] === "own") return involved;

  let inScope: SQL | undefined;
  if (scope === "branch") inScope = user.branchIds.length ? inArray(complaints.branchId, user.branchIds) : sql`false`;
  if (scope === "area") {
    inScope = user.areaId
      ? inArray(complaints.branchId, db.select({ id: branches.id }).from(branches).where(eq(branches.areaId, user.areaId)))
      : sql`false`;
  }
  const closedOnly = user.openOnlyAssigned ? eq(complaints.status, "closed") : undefined;
  if (!inScope && !closedOnly) return undefined;
  return or(involved, and(inScope, closedOnly));
}

export function withVisibility(user: CurrentUser, mod: DataViewModule, ...conds: (SQL | undefined)[]) {
  return and(visibleComplaints(user, mod), ...conds);
}
