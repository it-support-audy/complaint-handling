import Image from "next/image";
import Link from "next/link";
import { can, type ModuleKey } from "@/lib/rbac";
import type { CurrentUser } from "@/server/session";
import type { T } from "@/i18n/shared";
import { logoutAction } from "@/server/actions/app";
import { NavShell } from "./nav-shell";
import { NavLink } from "./nav";
import { Avatar } from "./ui";

const MAIN: { mod: ModuleKey; action: "V" | "C"; href: string }[] = [
  { mod: "dash", action: "V", href: "/dashboard" },
  { mod: "mine", action: "V", href: "/my-cases" },
  { mod: "log", action: "C", href: "/complaints/new" },
];
const DATA: { mod: ModuleKey; href: string }[] = [
  { mod: "survey", href: "/surveys" },
  { mod: "reviews", href: "/reviews" },
  { mod: "history", href: "/history" },
  { mod: "raport", href: "/raport" },
  { mod: "insights", href: "/insights" },
  { mod: "perf", href: "/performance" },
  { mod: "kb", href: "/kb" },
];
const MASTER: { mod: ModuleKey; href: string }[] = [
  { mod: "users", href: "/master/users" },
  { mod: "roles", href: "/master/roles" },
  { mod: "branches", href: "/master/branches" },
  { mod: "tax", href: "/master/taxonomy" },
];

export function Sidebar({ user, t, openCount }: { user: CurrentUser; t: T; openCount: number }) {
  const perms = user.role.permissions;
  const main = MAIN.filter((m) => can(perms, m.mod, m.action));
  const master = MASTER.filter((m) => can(perms, m.mod, "V"));
  // Company-wide credentials: only people who may edit roles (IT Admin) manage integrations.
  const integ = can(perms, "roles", "E");
  const data = DATA.filter((m) => can(perms, m.mod, "V"));
  const brand = (
    <>
      <Image src="/logo.png" alt="Audy Dental" width={278} height={159} className="h-9 w-auto flex-none lg:h-10" />
      <span className="truncate border-l border-line pl-2.5 text-[15px] font-extrabold text-navy">{t("common.brand")}</span>
    </>
  );
  const links = (
    <>
      {main.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} badge={m.mod === "mine" ? openCount : undefined} />
      ))}
      {data.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} />
      ))}
      {master.length || integ ? (
        <span className="flex-none px-3 pt-[18px] pb-1.5 text-[11px] font-extrabold tracking-[0.06em] whitespace-nowrap text-muted uppercase max-sm:text-xs">
          {t("nav.master")}
        </span>
      ) : null}
      {master.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} />
      ))}
      {integ ? <NavLink href="/master/integrations" icon="integ" label={t("nav.integ")} /> : null}
    </>
  );
  const footer = (
    <div className="mt-auto flex flex-none items-center gap-2.5 border-t border-line px-2.5 pt-4">
      <Link href="/profile" title={t("nav.profile")} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1 py-1 hover:bg-chip">
        <Avatar name={user.name} size={36} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-bold">{user.name}</span>
          <span className="truncate text-xs text-muted">{user.role.name}</span>
        </div>
      </Link>
      <form action={logoutAction} className="ml-auto">
        <button type="submit" title={t("common.signOut")} aria-label={t("common.signOut")} className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-soft hover:bg-chip">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
          </svg>
        </button>
      </form>
    </div>
  );
  return <NavShell brand={brand} links={links} footer={footer} menuLabel={t("common.menu")} closeLabel={t("common.close")} />;
}
