"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { numberTaxonomy, type TaxNode } from "@/lib/taxonomy";
import {
  addNodeAction,
  addUnitAction,
  deleteNodeAction,
  deleteUnitAction,
  updateNodeAction,
  updateUnitAction,
  type ActionResult,
} from "@/server/actions/master";

type Unit = { id: string; name: string; position: number; active: boolean };
type Perms = { create: boolean; edit: boolean; remove: boolean };

function AddRow({ placeholder, onAdd, disabled }: { placeholder: string; onAdd: (name: string) => void; disabled?: boolean }) {
  const [value, setValue] = useState("");
  const submit = () => {
    if (!value.trim()) return;
    onAdd(value.trim());
    setValue("");
  };
  return (
    <div className="flex gap-2">
      <input
        className={cn(inputCls, "!h-10")}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      <Button size="sm" className="!min-h-10" onClick={submit} disabled={disabled}>
        +
      </Button>
    </div>
  );
}

function Row({
  label,
  prefix,
  active,
  selected,
  onSelect,
  perms,
  onRename,
  onToggle,
  onDelete,
  trailing,
}: {
  label: string;
  prefix?: string;
  active: boolean;
  selected?: boolean;
  onSelect?: () => void;
  perms: Perms;
  onRename: (name: string) => void;
  onToggle: () => void;
  onDelete: () => void;
  trailing?: ReactNode;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(label);
  const commit = () => {
    setEditing(false);
    if (value.trim() && value.trim() !== label) onRename(value.trim());
    else setValue(label);
  };
  return (
    <div className={cn("group flex min-h-10 items-center gap-2 rounded-xl px-2.5", selected ? "bg-brand-soft" : "hover:bg-chip", !active && "opacity-55")}>
      {editing ? (
        <input
          autoFocus
          className={cn(inputCls, "!h-8 flex-1")}
          value={value}
          aria-label={t("tax.rename")}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setValue(label);
              setEditing(false);
            }
          }}
        />
      ) : (
        <button type="button" onClick={onSelect} className={cn("min-h-11 min-w-0 flex-1 py-1.5 text-left text-sm sm:min-h-0", onSelect && "cursor-pointer", selected ? "font-bold text-brand-dark" : "font-medium")}>
          {prefix ? <span className="mr-1.5 text-xs font-bold text-muted">{prefix}</span> : null}
          {label}
        </button>
      )}
      {trailing}
      <span className="flex flex-none items-center gap-1 text-xs font-semibold">
        {perms.edit ? (
          <>
            <button type="button" className="cursor-pointer rounded-md px-1.5 py-1 text-brand hover:bg-white" onClick={() => setEditing(true)}>
              {t("common.edit")}
            </button>
            <button type="button" className="cursor-pointer rounded-md px-1.5 py-1 text-soft hover:bg-white" onClick={onToggle}>
              {active ? t("tax.deactivate") : t("tax.activate")}
            </button>
          </>
        ) : null}
        {perms.remove ? (
          <button type="button" aria-label={t("common.delete")} className="cursor-pointer rounded-md px-1.5 py-1 text-special hover:bg-white" onClick={onDelete}>
            ×
          </button>
        ) : null}
      </span>
    </div>
  );
}

export function TaxonomyClient({ units, nodes, unitPerms, treePerms }: { units: Unit[]; nodes: TaxNode[]; unitPerms: Perms | null; treePerms: Perms | null }) {
  const { t, dict } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [path, setPath] = useState<(string | undefined)[]>([]);
  const numbered = useMemo(() => numberTaxonomy(nodes), [nodes]);

  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) window.alert(t(res.error));
      router.refresh();
    });
  const confirmThen = (fn: () => Promise<ActionResult>) => window.confirm(t("common.confirmDelete")) && run(fn);

  const columns = [0, 1, 2, 3].map((i) => {
    const parentId = i === 0 ? null : path[i - 1];
    return { parentId, items: parentId === undefined ? null : numbered.filter((n) => n.parentId === parentId) };
  });

  return (
    <div className={cn("grid gap-4", unitPerms && treePerms && "xl:grid-cols-[300px_1fr]", pending && "opacity-70")}>
      {unitPerms ? (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col">
            <h2 className="m-0 text-base font-extrabold">{t("tax.unitTitle")}</h2>
            <span className="text-[13px] text-muted">{t("tax.unitHint")}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            {units.map((u, i) => (
              <Row
                key={u.id}
                label={u.name}
                prefix={`${i + 1}.`}
                active={u.active}
                perms={unitPerms}
                onRename={(name) => run(() => updateUnitAction(u.id, { name }))}
                onToggle={() => run(() => updateUnitAction(u.id, { active: !u.active }))}
                onDelete={() => confirmThen(() => deleteUnitAction(u.id))}
              />
            ))}
          </div>
          {unitPerms.create ? <AddRow placeholder={t("tax.addUnit")} onAdd={(name) => run(() => addUnitAction(name))} disabled={pending} /> : null}
        </Card>
      ) : null}

      {treePerms ? (
        <Card className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-extrabold">{t("tax.treeTitle")}</h2>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
            {columns.map((col, i) => (
              <div key={i} className="flex min-h-[200px] flex-col gap-2 rounded-2xl border border-line p-2.5">
                <span className="px-1.5 text-[11px] font-extrabold tracking-wide text-muted uppercase max-sm:text-xs">{dict.tax.levels[i]}</span>
                {col.items === null ? (
                  <span className="px-1.5 text-[13px] text-muted">{t("tax.pickFirst")}</span>
                ) : (
                  <>
                    <div className="flex flex-col gap-0.5">
                      {col.items.map((n) => (
                        <Row
                          key={n.id}
                          label={n.label}
                          prefix={n.number}
                          active={n.active}
                          selected={path[i] === n.id}
                          onSelect={i < 3 ? () => setPath([...path.slice(0, i), n.id]) : undefined}
                          perms={treePerms}
                          onRename={(label) => run(() => updateNodeAction(n.id, { label }))}
                          onToggle={() => run(() => updateNodeAction(n.id, { active: !n.active }))}
                          onDelete={() =>
                            confirmThen(async () => {
                              const res = await deleteNodeAction(n.id);
                              if (res.ok && path[i] === n.id) setPath(path.slice(0, i));
                              return res;
                            })
                          }
                          trailing={n.childCount ? <span className="text-xs font-bold text-muted">{n.childCount}</span> : null}
                        />
                      ))}
                    </div>
                    {treePerms.create ? (
                      <AddRow placeholder={t("tax.addLabel", { level: dict.tax.levels[i] })} onAdd={(name) => run(() => addNodeAction(col.parentId ?? null, name))} disabled={pending} />
                    ) : null}
                  </>
                )}
              </div>
            ))}
          </div>
          <span className="text-xs text-muted">{t("tax.note")}</span>
        </Card>
      ) : null}
    </div>
  );
}
