"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SearchSelect } from "@/components/search-select";
import { Button, ErrorNote, Pill, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { runReviewSync, type SyncProgress } from "@/lib/review-sync-client";
import { loadLocationsAction, saveLocationsAction } from "@/server/actions/integrations";
import type { LocationView } from "@/server/review-sync";

const PAGE = 20;

/** Which branch each Google location belongs to. Reviews are only synced for matched locations. */
export function GbpLocations({ locations, branches }: { locations: LocationView[]; branches: { id: string; name: string }[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  /** Choices not saved yet; suggestions are shown but only saved when the admin presses Save. */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [err, setErr] = useState("");
  const [detail, setDetail] = useState("");
  const [result, setResult] = useState<SyncProgress | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [pending, start] = useTransition();
  const busy = pending || syncing;

  const valueOf = (l: LocationView) => draft[l.name] ?? l.branchId ?? l.suggestedId ?? "";
  const changed = locations.filter((l) => valueOf(l) !== (l.branchId ?? ""));
  const mapped = locations.filter((l) => l.branchId).length;
  const used = new Map<string, number>();
  for (const l of locations) if (valueOf(l)) used.set(valueOf(l), (used.get(valueOf(l)) ?? 0) + 1);
  const clash = locations.some((l) => (used.get(valueOf(l)) ?? 0) > 1);
  const needle = q.trim().toLowerCase();
  const found = needle ? locations.filter((l) => `${l.title} ${l.address}`.toLowerCase().includes(needle)) : locations;
  const shown = all ? found : found.slice(0, PAGE);
  const options = branches.map((b) => ({ value: b.id, label: b.name }));

  const sync = async () => {
    setSyncing(true);
    const r = await runReviewSync(true, setResult);
    setResult(r);
    setErr(r.error ? t(r.error) : "");
    setDetail(r.detail);
    setSyncing(false);
    router.refresh();
  };
  const load = () =>
    start(async () => {
      setErr("");
      setDetail("");
      const r = await loadLocationsAction();
      if (!r.ok) {
        setErr(t(r.error));
        setDetail("detail" in r ? r.detail : "");
      }
      router.refresh();
    });
  const save = () =>
    start(async () => {
      setErr("");
      setDetail("");
      const r = await saveLocationsAction(changed.map((l) => ({ name: l.name, branchId: valueOf(l) || null })));
      if (!r.ok) return setErr(t(r.error));
      setDraft({});
      router.refresh();
      void sync();
    });

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex flex-col gap-1">
        <h3 className="m-0 text-[15px] font-extrabold">{t("integ.locTitle")}</h3>
        <span className="max-w-[720px] text-[13px] text-muted">{t("integ.locSub")}</span>
      </div>
      {locations.length ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Pill tone={mapped === locations.length ? "ok" : "warn"}>{t("integ.locCount", { n: mapped, total: locations.length })}</Pill>
            {locations.length > PAGE ? (
              <input className={inputCls + " sm:!w-64"} value={q} placeholder={t("integ.locSearch")} aria-label={t("integ.locSearch")} onChange={(e) => setQ(e.target.value)} />
            ) : null}
          </div>
          <div className="flex flex-col divide-y divide-line rounded-xl border border-line">
            {shown.map((l) => {
              const value = valueOf(l);
              const guess = !l.branchId && l.suggestedId && value === l.suggestedId && draft[l.name] === undefined;
              const dup = value && (used.get(value) ?? 0) > 1;
              return (
                <div key={l.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 text-[13px]">
                  <div className="flex min-w-0 flex-[1_1_260px] flex-col">
                    <span className="font-bold">{l.title}</span>
                    {l.address ? <span className="text-xs text-muted">{l.address}</span> : null}
                    {l.error ? <span className="text-xs font-semibold text-special">{t(`integ.locErr.${l.error === "denied" ? "denied" : "http"}`)}</span> : null}
                    {!l.error && l.branchId && l.syncedAt ? <span className="text-xs text-muted">{t("integ.locSynced", { date: fmtDate(l.syncedAt, locale, true) })}</span> : null}
                  </div>
                  <div className="flex flex-[0_1_300px] flex-col gap-1">
                    <SearchSelect
                      label={t("integ.locBranch", { name: l.title })}
                      value={value}
                      options={options}
                      onChange={(v) => setDraft((d) => ({ ...d, [l.name]: v }))}
                      allowEmpty
                      emptyLabel={t("integ.locNone")}
                    />
                    {dup ? <span className="text-xs font-semibold text-special">{t("integ.locDup")}</span> : guess ? <span className="text-xs font-semibold text-warn">{t("integ.locGuess")}</span> : null}
                  </div>
                </div>
              );
            })}
            {shown.length === 0 ? <span className="px-3 py-2.5 text-[13px] text-muted">{t("common.noMatch")}</span> : null}
          </div>
          {found.length > shown.length ? (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
              {t("common.showAll", { n: found.length })}
            </Button>
          ) : null}
        </>
      ) : (
        <p className="m-0 text-[13px] text-soft">{t("integ.locEmpty")}</p>
      )}
      <ErrorNote>{err}</ErrorNote>
      {detail ? <span className="font-mono text-xs break-words text-muted">{detail}</span> : null}
      {result && !err ? (
        <span className="text-[13px] font-bold text-ok" role="status">
          {syncing ? t("reviews.syncBusyN", { added: result.added, left: result.remaining }) : t("reviews.syncDone", { added: result.added, updated: result.updated })}
        </span>
      ) : syncing ? (
        <span className="text-[13px] text-muted" role="status">
          {t("reviews.syncBusy")}
        </span>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {changed.length ? (
          <Button disabled={busy || clash} onClick={save}>
            {t("integ.locSave", { n: changed.length })}
          </Button>
        ) : null}
        {mapped ? (
          <Button variant="outline" disabled={busy} onClick={() => void sync()}>
            {t("reviews.syncNow")}
          </Button>
        ) : null}
        <Button variant={locations.length ? "ghost" : "primary"} disabled={busy} onClick={load}>
          {t(locations.length ? "integ.locReload" : "integ.locLoad")}
        </Button>
      </div>
    </div>
  );
}
