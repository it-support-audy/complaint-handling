"use client";

import { useState, useTransition, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Field, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { SCOPES, type Scope } from "@/lib/domain";
import { ACTIONS, DATA_VIEW_MODULES, MODULES, parentOf } from "@/lib/rbac";
import { deleteRoleAction, resetRoleAction, savePolicyAction, saveRoleAction } from "@/server/actions/master";

type Role = { id: string; name: string; scope: Scope; autoJoin: boolean; isSystem: boolean; permissions: Record<string, string>; dataView: Record<string, string>; seesAllOpen: boolean; userCount: number; hasDefault: boolean };
type Draft = { id?: string; name: string; scope: Scope; autoJoin: boolean; permissions: Record<string, string>; dataView: Record<string, string>; isSystem: boolean };

const toDraft = (r: Role): Draft => ({ id: r.id, name: r.name, scope: r.scope, autoJoin: r.autoJoin, permissions: { ...r.permissions }, dataView: { ...r.dataView }, isSystem: r.isSystem });

const cardsOf = (menu: string) => MODULES.filter((m) => parentOf(m.key) === menu);

export function RolesClient({ roles, perms, policy }: { roles: Role[]; policy: boolean; perms: { create: boolean; edit: boolean; remove: boolean; policy: boolean; policyEdit: boolean } }) {
  const { t } = useI18n();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(roles[0] ? toDraft(roles[0]) : null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  // Menus whose cards are unfolded in the matrix.
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const withCards = MODULES.filter((m) => cardsOf(m.key).length).map((m) => m.key as string);
  const allOpen = withCards.every((k) => unfolded.includes(k));
  const canWrite = draft?.id ? perms.edit : perms.create;
  const [polOn, setPolOn] = useState(policy);
  const [exempt, setExempt] = useState<string[]>(() => roles.filter((r) => r.seesAllOpen).map((r) => r.id));
  const savePolicy = (enabled: boolean, exemptRoleIds: string[]) => {
    setPolOn(enabled);
    setExempt(exemptRoleIds);
    start(async () => {
      const res = await savePolicyAction({ enabled, exemptRoleIds });
      if (!res.ok) window.alert(t(res.error));
      router.refresh();
    });
  };
  const seg = (on: boolean) => cn("min-h-7 cursor-pointer rounded-full px-2.5 text-xs font-bold disabled:cursor-not-allowed", on ? "bg-brand text-white" : "text-soft");

  const pick = (r: Role) => {
    setDraft(toDraft(r));
    setMsg(null);
  };
  const toggle = (mod: string, action: string) =>
    setDraft((d) => {
      if (!d) return d;
      const cur = d.permissions[mod] ?? "";
      const on = cur.includes(action);
      const next = { ...d.permissions, [mod]: on ? cur.replace(action, "") : cur + action };
      if (parentOf(mod)) {
        // A card that can be edited can be seen; a card that is hidden cannot be edited.
        if (action === "V" && on) next[mod] = "";
        else if (!on && !next[mod].includes("V")) next[mod] = `V${next[mod]}`;
      } else if (action === "V" && !on) {
        // Opening a menu shows its cards, unless some were chosen before.
        const cards = cardsOf(mod);
        if (!cards.some((m) => next[m.key])) for (const m of cards) next[m.key] = "V";
      }
      return { ...d, permissions: next };
    });

  const save = () =>
    draft &&
    start(async () => {
      const res = await saveRoleAction({ id: draft.id, name: draft.name, scope: draft.scope, autoJoin: draft.autoJoin, permissions: draft.permissions, dataView: draft.dataView });
      setMsg({ ok: res.ok, text: res.ok ? t("common.saved") : t(res.error) });
      if (res.ok && res.id) setDraft((d) => (d ? { ...d, id: res.id } : d));
      router.refresh();
    });
  const duplicate = () => {
    if (!draft) return;
    setDraft({ ...draft, id: undefined, isSystem: false, name: `${draft.name} ${t("roles.copySuffix")}`.slice(0, 80) });
    setMsg({ ok: true, text: t("roles.copied") });
  };
  const current = roles.find((r) => r.id === draft?.id);
  // After a reset, show the role's restored values once the page data comes back.
  const reloadId = useRef<string | null>(null);
  useEffect(() => {
    const r = roles.find((x) => x.id === reloadId.current);
    if (r) {
      reloadId.current = null;
      setDraft(toDraft(r));
    }
  }, [roles]);
  const reset = () => {
    if (!draft?.id || !window.confirm(t("roles.resetConfirm"))) return;
    start(async () => {
      const res = await resetRoleAction(draft.id!);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      setMsg({ ok: true, text: t("roles.resetDone") });
      reloadId.current = draft.id!;
      router.refresh();
    });
  };
  const remove = () => {
    if (!draft?.id || !window.confirm(t("common.confirmDelete"))) return;
    start(async () => {
      const res = await deleteRoleAction(draft.id!);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      const next = roles.find((r) => r.id !== draft.id);
      setDraft(next ? toDraft(next) : null);
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {perms.policy ? (
        <Card className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={polOn}
              aria-label={t("roles.polTitle")}
              disabled={!perms.policyEdit || pending}
              onClick={() => savePolicy(!polOn, exempt)}
              className={cn("relative mt-0.5 h-6 w-10 flex-none cursor-pointer rounded-full disabled:cursor-not-allowed", polOn ? "bg-brand" : "bg-[#C9D6DA]")}
            >
              <span className={cn("absolute top-[3px] h-[18px] w-[18px] rounded-full bg-white", polOn ? "left-[19px]" : "left-[3px]")} />
            </button>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-extrabold">{t("roles.polTitle")}</span>
              <span className="text-[13px] text-muted">{t("roles.polHint")}</span>
            </div>
          </div>
          {polOn ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-soft">{t("roles.polEx")}</span>
              {roles.map((r) => {
                const on = exempt.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    disabled={!perms.policyEdit || pending}
                    onClick={() => savePolicy(polOn, on ? exempt.filter((x) => x !== r.id) : [...exempt, r.id])}
                    className={cn("min-h-8 cursor-pointer rounded-full px-3 text-xs font-bold disabled:cursor-not-allowed", on ? "bg-brand text-white" : "bg-chip text-soft")}
                  >
                    {r.name}
                  </button>
                );
              })}
            </div>
          ) : null}
        </Card>
      ) : null}
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="flex flex-col gap-1 !p-3">
        {roles.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => pick(r)}
            className={cn(
              "flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-left text-sm",
              draft?.id === r.id ? "bg-brand-soft font-bold text-brand-dark" : "font-medium text-soft hover:bg-chip",
            )}
          >
            <span className="truncate">{r.name}</span>
            <span className="text-xs font-semibold text-muted">{r.userCount}</span>
          </button>
        ))}
        {perms.create ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              setDraft({ name: t("roles.newRole"), scope: "own", autoJoin: false, permissions: { mine: "V" }, dataView: {}, isSystem: false });
              setMsg(null);
            }}
          >
            + {t("roles.add")}
          </Button>
        ) : null}
      </Card>

      {draft ? (
        <Card className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("roles.roleName")} className="min-w-[220px] flex-1">
              <input className={inputCls} value={draft.name} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            {draft.isSystem ? <Pill tone="mild">{t("roles.system")}</Pill> : null}
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-extrabold">{t("roles.scopeTitle")}</span>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {SCOPES.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={!canWrite}
                  aria-pressed={draft.scope === s}
                  onClick={() => setDraft({ ...draft, scope: s })}
                  className={cn(
                    "flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-left disabled:cursor-not-allowed",
                    draft.scope === s ? "border-brand bg-brand-soft" : "border-line-strong bg-white",
                  )}
                >
                  <span className="text-sm font-bold">{t(`enums.scope.${s}`)}</span>
                  <span className="text-xs text-muted">{t(`enums.scopeHint.${s}`)}</span>
                </button>
              ))}
            </div>
            <label className="mt-1 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" disabled={!canWrite} checked={draft.autoJoin} onChange={(e) => setDraft({ ...draft, autoJoin: e.target.checked })} className="h-4 w-4 accent-[#0B7F70]" />
              {t("roles.autoJoin")}
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] font-extrabold">{t("roles.matrix")}</span>
              <span className="flex flex-wrap items-center gap-3 text-xs text-muted">
                {t("roles.matrixHint")}
                <button type="button" className="min-h-8 cursor-pointer font-bold text-brand-dark hover:underline" onClick={() => setUnfolded(allOpen ? [] : withCards)}>
                  {t(allOpen ? "roles.foldAll" : "roles.unfoldAll")}
                </button>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-muted">
                    <th className="border-b border-line px-2 py-2 text-left font-bold">{t("roles.module")}</th>
                    {ACTIONS.map((a) => (
                      <th key={a} className="border-b border-line px-2 py-2 text-center font-bold">
                        {t(`enums.action.${a}`)}
                      </th>
                    ))}
                    <th className="border-b border-line px-2 py-2 text-left font-bold">{t("roles.dataCol")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(["main", "data", "master"] as const).flatMap((group) => [
                    <tr key={group}>
                      <td colSpan={ACTIONS.length + 2} className="px-2 pt-3 pb-1 text-[11px] max-sm:text-xs font-extrabold tracking-wide text-muted uppercase">
                        {t(group === "main" ? "roles.gMain" : group === "data" ? "roles.gData" : "roles.gMaster")}
                      </td>
                    </tr>,
                    ...MODULES.filter((m) => m.group === group && (!parentOf(m.key) || unfolded.includes(parentOf(m.key)!))).map((m) => (
                      <tr key={m.key} className="border-b border-[#EEF4F5]">
                        {parentOf(m.key) ? (
                          <td className="py-2 pr-2 pl-7 text-[13px] text-soft">
                            <span className="mr-1.5 text-muted" aria-hidden="true">
                              └
                            </span>
                            {t(`roles.mod.${m.key}`)}
                          </td>
                        ) : (
                          <td className="px-2 py-2 font-semibold">
                            {t(`roles.mod.${m.key}`)}
                            {cardsOf(m.key).length ? (
                              <button
                                type="button"
                                aria-expanded={unfolded.includes(m.key)}
                                aria-label={`${t(`roles.mod.${m.key}`)} · ${t("roles.cards")}`}
                                onClick={() => setUnfolded((u) => (u.includes(m.key) ? u.filter((k) => k !== m.key) : [...u, m.key]))}
                                className="ml-2 inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full bg-chip px-2.5 text-xs font-bold text-soft"
                              >
                                {(draft.permissions[m.key] ?? "").includes("V") ? cardsOf(m.key).filter((c) => (draft.permissions[c.key] ?? "").includes("V")).length : 0}/{cardsOf(m.key).length} {t("roles.cards")} {unfolded.includes(m.key) ? "▴" : "▾"}
                              </button>
                            ) : null}
                          </td>
                        )}
                        {ACTIONS.map((a) => {
                          const offered = m.actions.includes(a);
                          const parent = parentOf(m.key);
                          // Cards follow their menu: without the menu's View they are off.
                          const closed = parent !== null && !(draft.permissions[parent] ?? "").includes("V");
                          const on = !closed && (draft.permissions[m.key] ?? "").includes(a);
                          const locked = closed || (draft.isSystem && (m.key === "users" || m.key === "roles"));
                          return (
                            <td key={a} className="px-2 py-2 text-center">
                              {offered ? (
                                <button
                                  type="button"
                                  disabled={!canWrite || locked}
                                  aria-pressed={on}
                                  aria-label={`${t(`roles.mod.${m.key}`)} · ${t(`enums.action.${a}`)}`}
                                  onClick={() => toggle(m.key, a)}
                                  className={cn(
                                    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-xs font-extrabold disabled:cursor-not-allowed disabled:opacity-60",
                                    on ? "bg-brand text-white" : "border border-line-strong bg-white text-transparent",
                                  )}
                                >
                                  ✓
                                </button>
                              ) : (
                                <span className="text-line-strong">·</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-2 py-2">
                          {(DATA_VIEW_MODULES as readonly string[]).includes(m.key) && (draft.permissions[m.key] ?? "").includes("V") ? (
                            <span className="inline-flex rounded-full border border-line-strong bg-white p-0.5">
                              {(["all", "own"] as const).map((v) => {
                                const cur = draft.scope === "own" ? "own" : (draft.dataView[m.key] ?? "all");
                                return (
                                  <button
                                    key={v}
                                    type="button"
                                    aria-pressed={cur === v}
                                    disabled={!canWrite || draft.scope === "own"}
                                    onClick={() => setDraft({ ...draft, dataView: { ...draft.dataView, [m.key]: v } })}
                                    className={seg(cur === v)}
                                  >
                                    {t(v === "all" ? "roles.dAll" : "roles.dOwn")}
                                  </button>
                                );
                              })}
                            </span>
                          ) : (
                            <span className="text-line-strong">—</span>
                          )}
                        </td>
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
            <span className="text-xs leading-relaxed text-muted">{t("roles.legend")}</span>
            <span className="text-xs text-muted">{t("roles.dataHint")}</span>
            <span className="text-xs text-muted">{t("roles.cardHint")}</span>
          </div>

          {msg ? msg.ok ? <p className="m-0 text-[13px] font-semibold text-ok">{msg.text}</p> : <ErrorNote>{msg.text}</ErrorNote> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted">{t("roles.audit")}</span>
            <div className="flex flex-wrap gap-2">
              {draft.id && perms.create ? (
                <Button variant="outline" onClick={duplicate} disabled={pending}>
                  {t("roles.duplicate")}
                </Button>
              ) : null}
              {draft.id && current?.hasDefault && perms.edit ? (
                <Button variant="outline" onClick={reset} disabled={pending}>
                  {t("roles.reset")}
                </Button>
              ) : null}
              {draft.id && !draft.isSystem && perms.remove ? (
                <Button variant="outline" className="!text-special" onClick={remove} disabled={pending}>
                  {t("common.delete")}
                </Button>
              ) : null}
              {canWrite ? (
                <Button onClick={save} disabled={pending}>
                  {t("common.save")}
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}
    </div>
    </div>
  );
}
