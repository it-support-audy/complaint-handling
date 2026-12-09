import Image from "next/image";
import Link from "next/link";
import { can, type ModuleKey } from "@/lib/rbac";
import type { CurrentUser } from "@/server/session";
import type { T } from "@/i18n/shared";
import { logoutAction } from "@/server/actions/app";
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
  const data = DATA.filter((m) => can(perms, m.mod, "V"));
  return (
    <nav
      aria-label="Main"
      className="flex w-full flex-none items-center gap-1 overflow-x-auto border-b border-line bg-white px-3 py-2.5 lg:sticky lg:top-0 lg:h-screen lg:w-[236px] lg:flex-col lg:items-stretch lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-3.5 lg:py-6"
    >
      <div className="flex flex-none items-center gap-2.5 pr-2.5 lg:px-2.5 lg:pb-6">
        <Image src="/logo.png" alt="Audy Dental" width={278} height={159} className="h-10 w-auto flex-none" />
        <span className="border-l border-line pl-2.5 text-[15px] font-extrabold text-navy max-sm:hidden">{t("common.brand")}</span>
      </div>
      {main.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} badge={m.mod === "mine" ? openCount : undefined} />
      ))}
      {data.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} />
      ))}
      {master.length ? (
        <span className="flex-none px-3 pt-0 pb-0 text-[11px] font-extrabold tracking-[0.06em] whitespace-nowrap text-muted uppercase max-lg:ml-1.5 max-lg:border-l max-lg:border-line lg:pt-[18px] lg:pb-1.5">
          {t("nav.master")}
        </span>
      ) : null}
      {master.map((m) => (
        <NavLink key={m.mod} href={m.href} icon={m.mod} label={t(`nav.${m.mod}`)} />
      ))}
      <div className="mt-auto flex flex-none items-center gap-2.5 border-line max-lg:ml-auto max-lg:pl-3 lg:border-t lg:px-2.5 lg:pt-4">
        <Link href="/profile" title={t("nav.profile")} className="flex min-w-0 items-center gap-2.5 rounded-xl hover:bg-chip">
          <Avatar name={user.name} size={36} />
          <div className="flex min-w-0 flex-col max-lg:hidden">
            <span className="truncate text-sm font-bold">{user.name}</span>
            <span className="truncate text-xs text-muted">{user.role.name}</span>
          </div>
        </Link>
        <form action={logoutAction} className="ml-auto">
          <button type="submit" title={t("common.signOut")} aria-label={t("common.signOut")} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-soft hover:bg-chip">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        </form>
      </div>
    </nav>
  );
}
