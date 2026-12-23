import { z } from "zod";
import { db, schema } from "@/db";
import { connectionLost } from "@/db/pool";
import { getI18n } from "@/i18n/server";
import { ForbiddenError, type CurrentUser } from "./session";

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export async function audit(user: CurrentUser, action: string, entity: string, entityId: string | null, detail?: unknown) {
  await db.insert(schema.auditLog).values({ userId: user.id, action, entity, entityId, detail: detail ?? null });
}

type DbError = Error & { code?: string; table?: string; column?: string; constraint?: string };

/**
 * An error nobody planned for. The user sees that it is not their input, with a code that tells IT
 * the reason (PostgreSQL's SQLSTATE, e.g. 42703 = missing column, or the name of a code error).
 * The log leaves out Drizzle's own message, as it repeats the values: names and phone numbers of patients.
 */
export async function unexpected(e: unknown): Promise<{ ok: false; error: string }> {
  let root = e as DbError & { cause?: unknown };
  while (root?.cause && typeof root.cause === "object") root = root.cause as typeof root;
  const code = root?.code ?? root?.name ?? "?";
  const { message, table, column, constraint, stack } = root ?? {};
  console.error(`[action] ${code}: ${message}`, { table, column, constraint, query: (e as { query?: string })?.query?.slice(0, 500), stack });
  if (connectionLost(e)) return fail("common.offline");
  const { t } = await getI18n();
  // Already a sentence, not a key: t() in the browser shows text it does not know as it is.
  return fail(code === "53100" ? t("common.dbFull") : t("common.failedServer", { code }));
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
    return unexpected(e);
  }
}
