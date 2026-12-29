"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { AuthError, CredentialsSignin } from "next-auth";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { signIn, signOut } from "@/auth";
import { db, schema } from "@/db";
import { LOCALE_COOKIE, type Locale } from "@/i18n/shared";
import { cleanCard, layoutSchema, type DashCard } from "@/lib/dash";
import { can } from "@/lib/rbac";
import { guarded } from "@/server/guard";
import { getCurrentUser } from "@/server/session";

export type LoginState = { error?: "invalid" | "locked" };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  try {
    await signIn("credentials", {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: "/",
    });
    return {};
  } catch (e) {
    if (e instanceof CredentialsSignin && e.code === "locked") return { error: "locked" };
    if (e instanceof AuthError) return { error: "invalid" };
    throw e; // the redirect on success is thrown too
  }
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}

/** The same, called by IdleLogout; the login page then says why. */
export async function idleLogoutAction() {
  await signOut({ redirectTo: "/login?idle=1" });
}

export async function setLocaleAction(locale: Locale) {
  (await cookies()).set(LOCALE_COOKIE, locale === "en" ? "en" : "id", {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
  revalidatePath("/", "layout");
}

export async function markNotificationsReadAction() {
  const user = await getCurrentUser();
  if (!user) return;
  await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(and(eq(schema.notifications.userId, user.id), isNull(schema.notifications.readAt)));
  revalidatePath("/", "layout");
}

/** Marks the user's own notifications about one case as read; called when they open it. */
export async function markCaseReadAction(complaintId: string) {
  const user = await getCurrentUser();
  if (!user || !z.uuid().safeParse(complaintId).success) return;
  await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(and(eq(schema.notifications.userId, user.id), eq(schema.notifications.complaintId, complaintId), isNull(schema.notifications.readAt)));
  revalidatePath("/", "layout");
}

/** Saves the user's own dashboard cards; null goes back to the default layout. */
export async function saveDashLayoutAction(cards: DashCard[] | null): Promise<{ ok: true } | { ok: false; error: string }> {
  return guarded(() => saveDashLayout(cards));
}

async function saveDashLayout(cards: DashCard[] | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "dashSource", "V")) return { ok: false, error: "common.forbidden" };
  let layout: DashCard[] | null = null;
  if (cards !== null) {
    const parsed = layoutSchema.safeParse(cards);
    if (!parsed.success) return { ok: false, error: "dash.errLayout" };
    layout = parsed.data.map(cleanCard);
  }
  await db.update(schema.users).set({ dashLayout: layout }).where(eq(schema.users.id, user.id));
  revalidatePath("/dashboard");
  return { ok: true };
}
