"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Field, Kpi, Modal, Pill, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { deleteBranchAction, saveBranchAction } from "@/server/actions/master";

type Branch = {
  id: string;
  code: string;
  name: string;
  city: string;
  address: string;
  areaId: string;
  picUserId: string;
  spvUserId: string;
  amUserId: string;
  tier: string;
  surveyTarget: number;
  mapsUrl: string;
  gbpReviewCount: number | null;
  gbpRating: number | null;
  active: boolean;
  open: number;
};
type Draft = Omit<Branch, "id" | "open"> & { id?: string; newArea: string };
type Person = { id: string; name: string; roleName: string; roleKey: string };

/** Which roles each branch assignment field may be filled from. */
const PIC_ROLES = ["head", "patrel", "spvp", "asman"];
const SPV_ROLES = ["spv"];
const AM_ROLES = ["am"];

export function BranchesClient({
  branches,
  areas,
  people,
  perms,
}: {
  branches: Branch[];
  areas: { id: string; name: string }[];
  people: Person[];
  perms: { create: boolean; edit: boolean; remove: boolean; export: boolean };
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const personName = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const areaName = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  const shown = branches.filter((b) => {
    const needle = q.trim().toLowerCase();
    return (!areaFilter || b.areaId === areaFilter) && (!needle || b.name.toLowerCase().includes(needle) || b.code.toLowerCase().includes(needle));
  });

  const open = (b?: Branch) => {
    setError("");
    setDraft(
      b
        ? { ...b, newArea: "" }
        : { code: "", name: "", city: "", address: "", areaId: areas[0]?.id ?? "", picUserId: "", spvUserId: "", amUserId: "", tier: "", surveyTarget: 0, mapsUrl: "", gbpReviewCount: null, gbpRating: null, active: true, newArea: "" },
    );
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const save = () =>
    draft &&
    start(async () => {
      const res = await saveBranchAction(draft);
      if (!res.ok) return setError(t(res.error));
      setDraft(null);
      router.refresh();
    });
  const remove = (b: Branch) => {
    if (!window.confirm(t("common.confirmDelete"))) return;
    start(async () => {
      const res = await deleteBranchAction(b.id);
      if (!res.ok) window.alert(t(res.error));
      router.refresh();
    });
  };

  const personSelect = (key: "picUserId" | "spvUserId" | "amUserId", label: string, roles: string[]) => {
    const current = draft?.[key] ?? "";
    // Only users whose role fits the field; keep an already-assigned person visible even if their role differs.
    const options = people.filter((p) => roles.includes(p.roleKey) || p.id === current);
    return (
      <Field label={label}>
        <select className={inputCls} value={current} onChange={(e) => set(key, e.target.value)}>
          <option value="">{t("common.none")}</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.roleName}
            </option>
          ))}
        </select>
      </Field>
    );
  };

  return (
    <>
      <div className="grid grid-cols-3 gap-3 sm:max-w-xl">
        <Kpi value={branches.filter((b) => b.active).length} label={t("branches.kActive")} />
        <Kpi value={areas.length} label={t("branches.kArea")} />
        <Kpi value={branches.filter((b) => b.active && !b.picUserId).length} label={t("branches.kNoPic")} tone="warn" />
      </div>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("branches.search")} aria-label={t("branches.search")} className={cn(inputCls, "max-w-xs")} />
          <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} aria-label={t("common.area")} className={cn(inputCls, "max-w-[200px]")}>
            <option value="">
              {t("common.all")} · {t("common.area")}
            </option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          {perms.export ? (
            <a href="/api/export/branches" className={cn(btnCls("outline"), "ml-auto")}>
              {t("common.exportAll")}
            </a>
          ) : null}
          {perms.create ? (
            <Button className={perms.export ? "" : "ml-auto"} onClick={() => open()}>
              + {t("branches.add")}
            </Button>
          ) : null}
        </div>
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs text-muted">
                {[t("branches.cCode"), t("common.branch"), t("common.area"), t("branches.pic"), t("branches.spv"), t("branches.am"), t("branches.cOpen"), t("common.status"), ""].map((h, i) => (
                  <th key={i} className="border-b border-line px-2 py-2 font-bold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id} className="border-b border-[#EEF4F5] last:border-0">
                  <td className="px-2 py-2.5 font-bold text-muted">{b.code}</td>
                  <td className="px-2 py-2.5">
                    <span className="flex flex-col">
                      <span className="font-bold">{b.name}</span>
                      {b.city ? <span className="text-xs text-muted">{b.city}</span> : null}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">{areaName.get(b.areaId) ?? t("common.none")}</td>
                  {[b.picUserId, b.spvUserId, b.amUserId].map((id, i) => (
                    <td key={i} className="px-2 py-2.5 text-soft">
                      {personName.get(id) ?? t("common.none")}
                    </td>
                  ))}
                  <td className="px-2 py-2.5 font-bold">{b.open}</td>
                  <td className="px-2 py-2.5">
                    <Pill tone={b.active ? "ok" : "neutral"}>{b.active ? t("common.active") : t("common.inactive")}</Pill>
                  </td>
                  <td className="px-2 py-2.5 text-right whitespace-nowrap">
                    {perms.edit ? (
                      <Button variant="ghost" size="sm" onClick={() => open(b)}>
                        {t("common.edit")}
                      </Button>
                    ) : null}
                    {perms.remove ? (
                      <Button variant="ghost" size="sm" className="ml-1.5 !text-special" onClick={() => remove(b)} disabled={pending}>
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
        <span className="text-xs text-muted">{t("branches.foot")}</span>
      </Card>

      {draft ? (
        <Modal title={draft.id ? t("branches.formEdit") : t("branches.formAdd")} onClose={() => setDraft(null)}>
          <div className="flex flex-col gap-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label={t("branches.fCode")} required>
                <input className={inputCls} value={draft.code} maxLength={8} onChange={(e) => set("code", e.target.value.toUpperCase())} />
              </Field>
              <Field label={t("common.name")} required>
                <input className={inputCls} value={draft.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label={t("branches.cCity")}>
                <input className={inputCls} value={draft.city} onChange={(e) => set("city", e.target.value)} />
              </Field>
              <Field label={t("common.area")}>
                <select className={inputCls} value={draft.areaId} onChange={(e) => set("areaId", e.target.value)}>
                  <option value="">{t("common.none")}</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("branches.newArea")}>
                <input className={inputCls} value={draft.newArea} onChange={(e) => set("newArea", e.target.value)} />
              </Field>
              <Field label={t("branches.fAddress")}>
                <input className={inputCls} value={draft.address} onChange={(e) => set("address", e.target.value)} />
              </Field>
              {personSelect("picUserId", t("branches.pic"), PIC_ROLES)}
              {personSelect("spvUserId", t("branches.spv"), SPV_ROLES)}
              {personSelect("amUserId", t("branches.am"), AM_ROLES)}
              <Field label={t("branches.fTier")} hint={t("branches.fTierHint")}>
                <input className={inputCls} list="branch-tiers" value={draft.tier} onChange={(e) => set("tier", e.target.value)} />
                <datalist id="branch-tiers">
                  {["Luxury", "Premiere", "New 2025", "New 2024"].map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              </Field>
              {/* The Raport survey-link target is fixed at 4.80 now, so the per-branch number is no longer asked. */}
              <Field label={t("branches.fMaps")} className="sm:col-span-2">
                <input className={inputCls} type="url" placeholder="https://maps.google.com/…" value={draft.mapsUrl} onChange={(e) => set("mapsUrl", e.target.value)} />
              </Field>
              <Field label={t("branches.fGbpCount")} hint={t("branches.fGbpHint")}>
                <input
                  className={inputCls}
                  type="number"
                  min={0}
                  placeholder="611"
                  value={draft.gbpReviewCount ?? ""}
                  onChange={(e) => set("gbpReviewCount", e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0)))}
                />
              </Field>
              <Field label={t("branches.fGbpRating")}>
                <input
                  className={inputCls}
                  type="number"
                  min={1}
                  max={5}
                  step={0.1}
                  placeholder="5,0"
                  value={draft.gbpRating ?? ""}
                  onChange={(e) => set("gbpRating", e.target.value === "" ? null : Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={draft.active} onChange={(e) => set("active", e.target.checked)} className="h-4 w-4 accent-[#0B7F70]" />
              {t("branches.fActive")}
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
