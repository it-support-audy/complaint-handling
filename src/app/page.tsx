import { redirect } from "next/navigation";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { logoutAction } from "@/server/actions/app";
import { requireUser } from "@/server/session";
import { btnCls } from "@/components/ui";

const HOMES = [
  ["dash", "V", "/dashboard"],
  ["mine", "V", "/my-cases"],
  ["log", "C", "/complaints/new"],
  ["users", "V", "/master/users"],
  ["roles", "V", "/master/roles"],
  ["branches", "V", "/master/branches"],
  ["tax", "V", "/master/taxonomy"],
] as const;

export default async function Home() {
  const user = await requireUser();
  for (const [mod, action, href] of HOMES) {
    if (can(user.role.permissions, mod, action)) redirect(href);
  }
  const { t } = await getI18n();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="m-0 max-w-sm text-muted">{t("common.noAccess")}</p>
      <form action={logoutAction}>
        <button type="submit" className={btnCls("outline")}>
          {t("common.signOut")}
        </button>
      </form>
    </main>
  );
}
