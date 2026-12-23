import { z } from "zod";
import { db, schema } from "@/db";
import { connectionLost } from "@/db/pool";
import { ForbiddenError, type CurrentUser } from "./session";

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export async function audit(user: CurrentUser, action: string, entity: string, entityId: string | null, detail?: unknown) {
  await db.insert(schema.auditLog).values({ userId: user.id, action, entity, entityId, detail: detail ?? null });
}

/** Runs an action body, mapping permission, validation and constraint failures to message keys. */
export async function guarded<T extends object>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("common.forbidden");
    if (e instanceof z.ZodError) return fail("common.failed");
    const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
    if (code === "23503") return fail("common.inUse");
    if (code === "23505") return fail("common.duplicate");
    console.error(e);
    return fail(connectionLost(e) ? "common.offline" : "common.failed");
  }
}
