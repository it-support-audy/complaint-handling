"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, ErrorNote, Field, Kpi, Modal, Pill, cn, inputCls, btnCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { jakartaDay } from "@/lib/domain";
import { TEAMS, type Team } from "@/lib/domain";
import { deleteUserAction, saveUserAction } from "@/server/actions/master";

type UserRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  gchatUserId: string;
  roleId: string;
  roleName: string;
  team: Team;
  areaId: string;
  branchIds: string[];
  active: boolean;
  leaveUntil: string;
  lastLogin: string;
};
type Opt = { id: string; name: string };
type Draft = Omit<UserRow, "roleName" | "lastLogin" | "id"> & { id?: string; password: string };

export function UsersClient({
  users,
  roles,
  branches,
  areas,
  perms,
  meId,
}: {
  users: UserRow[];
  roles: (Opt & { scope: string })[];
  branches: Opt[];
  areas: Opt[];
  perms: { create: boolean; edit: boolean; remove: boolean; export: boolean };
  meId: string;
}) {
  const today = jakartaDay();
  const { t } = useI18n();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return users.filter(
      (u) => (!roleFilter || u.roleId === roleFilter) && (!needle || u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle)),
    );
  }, [users, q, roleFilter]);
  /** Roles limited to the user's own branches: without a branch they open nothing. */
  const lacksBranch = (u: { roleId: string; branchIds: string[] }) => !u.branchIds.length && ["branch", "own"].includes(roles.find((r) => r.id === u.roleId)?.scope ?? "");
  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);

  const open = (u?: UserRow) => {
    setError("");
    setDraft(
      u
        ? { id: u.id, name: u.name, email: u.email, phone: u.phone, gchatUserId: u.gchatUserId, roleId: u.roleId, team: u.team, areaId: u.areaId, branchIds: u.branchIds, active: u.active, leaveUntil: u.leaveUntil, password: "" }
        : { name: "", email: "", phone: "", gchatUserId: "", roleId: roles[0]?.id ?? "", team: "branch", areaId: "", branchIds: [], active: true, leaveUntil: "", password: "" },
    );
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  const save = () =>
    draft &&
    start(async () => {
      const res = await saveUserAction(draft);
      if (!res.ok) return setError(t(res.error));
      setDraft(null);
      router.refresh();
    });
  const remove = (u: UserRow) => {
    if (!window.confirm(t("common.confirmDelete"))) return;
    start(async () => {
      const res = await deleteUserAction(u.id);
      if (!res.ok) window.alert(t(res.error));
      router.refresh();
    });
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <Kpi value={users.filter((u) => u.active).length} label={t("users.kActive")} />
        <Kpi value={users.filter((u) => !u.active).length} label={t("users.kInactive")} />
      </div>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("users.search")} aria-label={t("users.search")} className={cn(inputCls, "max-w-xs")} />
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t("common.role")} className={cn(inputCls, "max-w-[220px]")}>
            <option value="">{t("users.allRoles")}</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {perms.export ? (
            <a href="/api/export/users" className={cn(btnCls("outline"), "ml-auto")}>
              {t("common.exportAll")}
            </a>
          ) : null}
          {perms.create ? (
            <Button className={perms.export ? "" : "ml-auto"} onClick={() => open()}>
              + {t("users.add")}
            </Button>
          ) : null}
        </div>
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs text-muted">
                {[t("common.name"), t("common.role"), t("common.team"), t("users.cBranch"), t("users.cLast"), t("common.status"), ""].map((h, i) => (
                  <th key={i} className="border-b border-line px-2 py-2 font-bold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id} className="border-b border-[#EEF4F5] last:border-0">
                  <td className="px-2 py-2.5">
                    <span className="flex items-center gap-2.5">
                      <Avatar name={u.name} />
                      <span className="flex min-w-0 flex-col">
                        <span className="font-bold">{u.name}</span>
                        <span className="text-xs text-muted">{u.email}</span>
                      </span>
                    </span>
                  </td>
                  <td className="px-2 py-2.5">{u.roleName}</td>
                  <td className="px-2 py-2.5">{t(`enums.team.${u.team}`)}</td>
                  <td className="px-2 py-2.5 text-soft">
                    {lacksBranch(u) ? (
                      <Pill tone="warn">{t("users.needBranch")}</Pill>
                    ) : u.branchIds.length === 0 ? (
                      t("common.none")
                    ) : u.branchIds.length <= 2 ? (
                      u.branchIds.map((id) => branchName.get(id)).join(", ")
                    ) : (
                      t("users.nBranches", { n: u.branchIds.length })
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-soft">{u.lastLogin || t("users.never")}</td>
                  <td className="px-2 py-2.5">
                    <Pill tone={u.active ? "ok" : "neutral"}>{u.active ? t("common.active") : t("common.inactive")}</Pill>
                    {u.active && u.leaveUntil && u.leaveUntil >= today ? (
                      <Pill tone="warn" className="ml-1">
                        {t("users.onLeave", { date: u.leaveUntil })}
                      </Pill>
                    ) : null}
                  </td>
                  <td className="px-2 py-2.5 text-right whitespace-nowrap">
                    {perms.edit ? (
                      <Button variant="ghost" size="sm" onClick={() => open(u)}>
                        {t("common.edit")}
                      </Button>
                    ) : null}
                    {perms.remove && u.id !== meId ? (
                      <Button variant="ghost" size="sm" className="ml-1.5 !text-special" onClick={() => remove(u)} disabled={pending}>
                        {t("common.delete")}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? <p className="m-0 py-4 text-sm text-muted">{t("common.empty")}</p> : null}
        </div>
      </Card>

      {draft ? (
        <Modal title={draft.id ? t("users.formEdit") : t("users.formAdd")} onClose={() => setDraft(null)}>
          <div className="flex flex-col gap-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label={t("common.name")} required>
                <input className={inputCls} value={draft.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label={t("common.email")} required>
                <input className={inputCls} type="email" value={draft.email} onChange={(e) => set("email", e.target.value)} />
              </Field>
              <Field label={t("common.phone")}>
                <input className={inputCls} value={draft.phone} onChange={(e) => set("phone", e.target.value)} />
              </Field>
              <Field label={t("users.fGchat")} hint={t("users.fGchatHint")}>
                <input className={inputCls} inputMode="numeric" value={draft.gchatUserId} placeholder="123456789012345678901" onChange={(e) => set("gchatUserId", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label={t("common.role")} required>
                <select className={inputCls} value={draft.roleId} onChange={(e) => set("roleId", e.target.value)}>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {t(`enums.scope.${r.scope}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("common.team")} required>
                <select className={inputCls} value={draft.team} onChange={(e) => set("team", e.target.value as Team)}>
                  {TEAMS.map((tm) => (
                    <option key={tm} value={tm}>
                      {t(`enums.team.${tm}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("users.fArea")} hint={t("users.fAreaHint")}>
                <select className={inputCls} value={draft.areaId} onChange={(e) => set("areaId", e.target.value)}>
                  <option value="">{t("common.none")}</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="flex flex-col gap-1.5 text-xs font-bold text-soft">
              <span>{t("users.fBranches")}</span>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-[10px] border border-line-strong p-2">
                {branches.map((b) => {
                  const on = draft.branchIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set("branchIds", on ? draft.branchIds.filter((x) => x !== b.id) : [...draft.branchIds, b.id])}
                      className={cn("cursor-pointer rounded-full px-3 py-1 text-xs font-semibold", on ? "bg-brand text-white" : "bg-chip text-soft")}
                    >
                      {b.name}
                    </button>
                  );
                })}
              </div>
              <span className={lacksBranch(draft) ? "font-bold text-warn" : "font-normal text-muted"}>{t("users.fBranchesHint")}</span>
            </div>
            <Field label={draft.id ? t("users.fPasswordEdit") : t("users.fPassword")} hint={t("users.fPasswordHint")} required={!draft.id}>
              <input className={inputCls} type="password" autoComplete="new-password" value={draft.password} onChange={(e) => set("password", e.target.value)} />
            </Field>
            <Field label={t("users.fLeave")} hint={t("users.fLeaveHint")}>
              <input className={inputCls} type="date" value={draft.leaveUntil} onChange={(e) => set("leaveUntil", e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={draft.active} onChange={(e) => set("active", e.target.checked)} className="h-4 w-4 accent-[#0B7F70]" />
              {t("users.fActive")}
            </label>
            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDraft(null)}>
                {t("common.cancel")}
              </Button>
              <Button onClick={save} disabled={pending}>
                {t("common.save")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
