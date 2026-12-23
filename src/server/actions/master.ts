"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { connectionLost } from "@/db/pool";
import { SCOPES, TEAMS } from "@/lib/domain";
import { DEFAULT_ROLES, sanitizeDataView, sanitizePermissions } from "@/lib/rbac";
import { actionUser, ForbiddenError, type CurrentUser } from "@/server/session";
import { clearFailures } from "@/server/login-limit";

const { users, roles, branches, areas, userBranches, taxonomyUnits, taxonomyNodes, auditLog } = schema;

export type ActionResult = { ok: true } | { ok: false; error: string };
const fail = (error: string): ActionResult => ({ ok: false, error });
const done: ActionResult = { ok: true };

async function audit(user: CurrentUser, action: string, entity: string, entityId: string | null, detail?: unknown) {
  await db.insert(auditLog).values({ userId: user.id, action, entity, entityId, detail: detail ?? null });
}

/** Runs an action body, mapping permission and constraint failures to message keys. */
async function guard(fn: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("common.forbidden");
    const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
    if (code === "23503") return fail("common.inUse");
    if (e instanceof z.ZodError) return fail("common.failed");
    console.error(e);
    return fail(connectionLost(e) ? "common.offline" : "common.failed");
  }
}

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? null : v), uuid.nullable());

/* ---------------- users ---------------- */

const userSchema = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().trim().max(40).optional().default(""),
  gchatUserId: z.union([z.literal(""), z.string().trim().regex(/^\d{5,30}$/)]).optional().default(""),
  roleId: uuid,
  team: z.enum(TEAMS),
  areaId: optUuid,
  branchIds: z.array(uuid).max(200),
  active: z.boolean(),
  leaveUntil: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().default(""),
  password: z.string().max(200).optional().default(""),
});

export async function saveUserAction(input: z.input<typeof userSchema>): Promise<ActionResult> {
  return guard(async () => {
    const v = userSchema.parse(input);
    const me = await actionUser("users", v.id ? "E" : "C");
    if (!v.id && v.password.length < 8) return fail("users.fPasswordHint");
    if (v.password && v.password.length < 8) return fail("users.fPasswordHint");
    if (v.id === me.id && !v.active) return fail("users.errSelf");
    const clash = await db
      .select({ id: users.id })
      .from(users)
      .where(v.id ? and(eq(users.email, v.email), ne(users.id, v.id)) : eq(users.email, v.email));
    if (clash.length) return fail("users.errEmail");

    const base = { name: v.name, email: v.email, phone: v.phone || null, gchatUserId: v.gchatUserId || null, roleId: v.roleId, team: v.team, areaId: v.areaId, active: v.active, leaveUntil: v.leaveUntil || null };
    await db.transaction(async (tx) => {
      let id = v.id;
      if (id) {
        await tx
          .update(users)
          .set(v.password ? { ...base, passwordHash: await bcrypt.hash(v.password, 10) } : base)
          .where(eq(users.id, id));
        await tx.delete(userBranches).where(eq(userBranches.userId, id));
      } else {
        const [row] = await tx
          .insert(users)
          .values({ ...base, passwordHash: await bcrypt.hash(v.password, 10) })
          .returning({ id: users.id });
        id = row.id;
      }
      if (v.branchIds.length) await tx.insert(userBranches).values(v.branchIds.map((branchId) => ({ userId: id!, branchId })));
    });
    // A new password from the admin also lifts a sign-in lock on the account.
    if (v.password) await clearFailures(v.email);
    await audit(me, v.id ? "update" : "create", "user", v.id ?? v.email, { ...base, passwordChanged: Boolean(v.password) });
    revalidatePath("/master/users");
    return done;
  });
}

export async function deleteUserAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("users", "D");
    if (uuid.parse(id) === me.id) return fail("users.errSelf");
    await db.delete(users).where(eq(users.id, id));
    await audit(me, "delete", "user", id);
    revalidatePath("/master/users");
    return done;
  });
}

/* ---------------- roles ---------------- */

const roleSchema = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(2).max(80),
  scope: z.enum(SCOPES),
  autoJoin: z.boolean(),
  permissions: z.record(z.string(), z.string().max(8)),
  dataView: z.record(z.string(), z.string().max(8)).optional().default({}),
});

export async function saveRoleAction(input: z.input<typeof roleSchema>): Promise<ActionResult & { id?: string }> {
  return guard(async () => {
    const v = roleSchema.parse(input);
    const me = await actionUser("roles", v.id ? "E" : "C");
    const permissions = sanitizePermissions(v.permissions);
    const dataView = sanitizeDataView(v.dataView);
    let id = v.id;
    if (id) {
      const [current] = await db.select().from(roles).where(eq(roles.id, id));
      if (!current) return fail("common.failed");
      // The system role must always be able to manage users and roles, or nobody could undo a mistake.
      if (current.isSystem) Object.assign(permissions, { users: `VCED${permissions.users?.includes("X") ? "X" : ""}`, roles: "VCED" });
      await db.update(roles).set({ name: v.name, scope: v.scope, autoJoin: v.autoJoin, permissions, dataView }).where(eq(roles.id, id));
    } else {
      const key = `r_${Date.now().toString(36)}`;
      const [row] = await db.insert(roles).values({ key, name: v.name, scope: v.scope, autoJoin: v.autoJoin, permissions, dataView }).returning({ id: roles.id });
      id = row.id;
    }
    await audit(me, v.id ? "update" : "create", "role", id, { name: v.name, scope: v.scope, autoJoin: v.autoJoin, permissions, dataView });
    revalidatePath("/", "layout");
    return { ok: true, id } as ActionResult & { id: string };
  }) as Promise<ActionResult & { id?: string }>;
}

/** Puts a built-in role back to its default access (name, scope, auto-join, menus, data view). */
export async function resetRoleAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("roles", "E");
    const [role] = await db.select().from(roles).where(eq(roles.id, uuid.parse(id)));
    const def = role && DEFAULT_ROLES.find((r) => r.key === role.key);
    if (!def) return fail("roles.noDefault");
    const values = { name: def.name, scope: def.scope, autoJoin: def.autoJoin, permissions: def.permissions as Record<string, string>, dataView: (def.dataView ?? {}) as Record<string, string>, seesAllOpen: def.seesAllOpen ?? false };
    await db.update(roles).set(values).where(eq(roles.id, id));
    await audit(me, "reset", "role", id, values);
    revalidatePath("/", "layout");
    return done;
  });
}

export async function deleteRoleAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("roles", "D");
    const [role] = await db.select().from(roles).where(eq(roles.id, uuid.parse(id)));
    if (!role || role.isSystem) return fail("roles.system");
    await db.delete(roles).where(eq(roles.id, id));
    await audit(me, "delete", "role", id, { name: role.name });
    revalidatePath("/master/roles");
    return done;
  });
}

/** The "open complaints only visible to the assigned person" switch and the roles exempt from it. */
export async function savePolicyAction(input: { enabled: boolean; exemptRoleIds: string[] }): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("rolesPolicy", "E");
    const enabled = Boolean(input.enabled);
    const exempt = z.array(uuid).max(200).parse(input.exemptRoleIds);
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.appSettings)
        .values({ key: "openOnlyAssigned", value: enabled })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: enabled } });
      await tx.update(roles).set({ seesAllOpen: false });
      if (exempt.length) await tx.update(roles).set({ seesAllOpen: true }).where(inArray(roles.id, exempt));
    });
    await audit(me, "update", "policy", "openOnlyAssigned", { enabled, exempt });
    revalidatePath("/", "layout");
    return done;
  });
}

/* ---------------- branches ---------------- */

const branchSchema = z.object({
  id: uuid.optional(),
  code: z.string().trim().toUpperCase().min(2).max(8),
  name: z.string().trim().min(2).max(80),
  city: z.string().trim().max(80).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  areaId: optUuid,
  newArea: z.string().trim().max(60).optional().default(""),
  picUserId: optUuid,
  spvUserId: optUuid,
  amUserId: optUuid,
  tier: z.string().trim().max(40).optional().default(""),
  surveyTarget: z.number().int().min(0).max(100_000).optional().default(0),
  mapsUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(500)]).optional().default(""),
  gbpReviewCount: z.number().int().min(0).max(10_000_000).nullable().optional().default(null),
  gbpRating: z.number().min(1).max(5).nullable().optional().default(null),
  active: z.boolean(),
});

export async function saveBranchAction(input: z.input<typeof branchSchema>): Promise<ActionResult> {
  return guard(async () => {
    const v = branchSchema.parse(input);
    const me = await actionUser("branches", v.id ? "E" : "C");
    const clash = await db
      .select({ id: branches.id })
      .from(branches)
      .where(v.id ? and(eq(branches.code, v.code), ne(branches.id, v.id)) : eq(branches.code, v.code));
    if (clash.length) return fail("branches.errCode");
    let areaId = v.areaId;
    if (v.newArea) {
      const [existing] = await db.select().from(areas).where(sql`lower(${areas.name}) = ${v.newArea.toLowerCase()}`);
      areaId = existing?.id ?? (await db.insert(areas).values({ name: v.newArea }).returning({ id: areas.id }))[0].id;
    }
    const values = {
      code: v.code,
      name: v.name,
      city: v.city || null,
      address: v.address || null,
      areaId,
      picUserId: v.picUserId,
      spvUserId: v.spvUserId,
      amUserId: v.amUserId,
      tier: v.tier || null,
      surveyTarget: v.surveyTarget,
      mapsUrl: v.mapsUrl || null,
      active: v.active,
    };
    // The Google review count is kept apart so its "as of" time only moves when it changes.
    const [before] = v.id ? await db.select({ c: branches.gbpReviewCount, r: branches.gbpRating }).from(branches).where(eq(branches.id, v.id)) : [];
    const gbpChanged = !before || before.c !== v.gbpReviewCount || before.r !== v.gbpRating;
    const gbp = gbpChanged ? { gbpReviewCount: v.gbpReviewCount, gbpRating: v.gbpRating, gbpUpdatedAt: v.gbpReviewCount === null ? null : new Date() } : {};
    if (v.id) await db.update(branches).set({ ...values, ...gbp }).where(eq(branches.id, v.id));
    else await db.insert(branches).values({ ...values, ...gbp });
    await audit(me, v.id ? "update" : "create", "branch", v.id ?? v.code, values);
    revalidatePath("/master/branches");
    return done;
  });
}

export async function deleteBranchAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("branches", "D");
    await db.delete(branches).where(eq(branches.id, uuid.parse(id)));
    await audit(me, "delete", "branch", id);
    revalidatePath("/master/branches");
    return done;
  });
}

/* ---------------- taxonomy ---------------- */

const label = z.string().trim().min(1).max(120);

export async function addUnitAction(name: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxUnits", "C");
    const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${taxonomyUnits.position}), -1)::int` }).from(taxonomyUnits);
    await db.insert(taxonomyUnits).values({ name: label.parse(name), position: n + 1 });
    await audit(me, "create", "taxonomy_unit", null, { name });
    revalidatePath("/master/taxonomy");
    return done;
  });
}

export async function updateUnitAction(id: string, patch: { name?: string; active?: boolean }): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxUnits", "E");
    const set: { name?: string; active?: boolean } = {};
    if (patch.name !== undefined) set.name = label.parse(patch.name);
    if (patch.active !== undefined) set.active = Boolean(patch.active);
    await db.update(taxonomyUnits).set(set).where(eq(taxonomyUnits.id, uuid.parse(id)));
    await audit(me, "update", "taxonomy_unit", id, set);
    revalidatePath("/master/taxonomy");
    return done;
  });
}

export async function deleteUnitAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxUnits", "D");
    await db.delete(taxonomyUnits).where(eq(taxonomyUnits.id, uuid.parse(id)));
    await audit(me, "delete", "taxonomy_unit", id);
    revalidatePath("/master/taxonomy");
    return done;
  });
}

export async function addNodeAction(parentId: string | null, name: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxTree", "C");
    let level = 1;
    if (parentId) {
      const [parent] = await db.select().from(taxonomyNodes).where(eq(taxonomyNodes.id, uuid.parse(parentId)));
      if (!parent || parent.level >= 4) return fail("common.failed");
      level = parent.level + 1;
    }
    const [{ n }] = await db
      .select({ n: sql<number>`coalesce(max(${taxonomyNodes.position}), -1)::int` })
      .from(taxonomyNodes)
      .where(parentId ? eq(taxonomyNodes.parentId, parentId) : sql`${taxonomyNodes.parentId} is null`);
    await db.insert(taxonomyNodes).values({ parentId, level, label: label.parse(name), position: n + 1 });
    await audit(me, "create", "taxonomy_node", null, { parentId, name });
    revalidatePath("/master/taxonomy");
    return done;
  });
}

export async function updateNodeAction(id: string, patch: { label?: string; active?: boolean }): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxTree", "E");
    const set: { label?: string; active?: boolean } = {};
    if (patch.label !== undefined) set.label = label.parse(patch.label);
    if (patch.active !== undefined) set.active = Boolean(patch.active);
    await db.update(taxonomyNodes).set(set).where(eq(taxonomyNodes.id, uuid.parse(id)));
    await audit(me, "update", "taxonomy_node", id, set);
    revalidatePath("/master/taxonomy");
    return done;
  });
}

export async function deleteNodeAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const me = await actionUser("taxTree", "D");
    await db.delete(taxonomyNodes).where(eq(taxonomyNodes.id, uuid.parse(id)));
    await audit(me, "delete", "taxonomy_node", id);
    revalidatePath("/master/taxonomy");
    return done;
  });
}
