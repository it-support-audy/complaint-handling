"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AvatarStack, Button, Card, Modal, Pill, SEVERITY_DOT, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { CARD_KINDS, DEFAULT_CARDS, KIND_VALUES, cardMatches, cleanCard, type CardKind, type DashCard } from "@/lib/dash";
import type { Severity } from "@/lib/domain";
import { saveDashLayoutAction } from "@/server/actions/app";

export type DashRow = {
  id: string;
  code: string;
  date: string;
  patient: string;
  summary: string;
  source: string;
  category: string;
  severity: Severity;
  branch: string;
  stage: string;
  members: string[];
};

const valueLabel = (t: (k: string) => string, kind: CardKind, v: string) => (kind === "keyword" ? `“${v}”` : t(`enums.${kind}.${v}`));

export function DashCards({ cards: saved, rows, canOpen }: { cards: DashCard[]; rows: DashRow[]; canOpen: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [cards, setCards] = useState(saved);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const titleOf = (c: DashCard) => c.title ?? (DEFAULT_CARDS.some((d) => d.id === c.id) ? t(`dash.card.${c.id}`) : t("dash.newCard"));
  const filterOf = (c: DashCard) => `${t(`dash.kind.${c.kind}`)} = ${c.values.map((v) => valueLabel(t, c.kind, v)).join(", ") || "—"}`;
  const update = (id: string, patch: Partial<DashCard>) => setCards((cs) => cs.map((c) => (c.id === id ? cleanCard({ ...c, ...patch }) : c)));
  const move = (i: number, dir: -1 | 1) =>
    setCards((cs) => {
      const j = i + dir;
      if (j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const add = () => setCards((cs) => [...cs, { id: `c${Date.now().toString(36)}`, title: null, kind: "source", values: [] }]);
  const save = () =>
    start(async () => {
      const res = await saveDashLayoutAction(cards);
      if (!res.ok) return setError(t(res.error));
      setError("");
      setEditing(false);
      router.refresh();
    });
  const reset = () =>
    start(async () => {
      const res = await saveDashLayoutAction(null);
      if (!res.ok) return setError(t(res.error));
      setCards(DEFAULT_CARDS);
      setEditing(false);
      router.refresh();
    });

  const open = cards.find((c) => c.id === openId);
  const openRows = open ? rows.filter((r) => cardMatches(open, r)) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-extrabold">{t("dash.bySource")}</h2>
        <div className="flex flex-wrap gap-2">
          {editing ? (
            <>
              <Button variant="outline" size="sm" onClick={reset} disabled={pending}>
                {t("dash.reset")}
              </Button>
              <Button variant="outline" size="sm" onClick={add} disabled={cards.length >= 12}>
                + {t("dash.addCard")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => {
                  setCards(saved);
                  setEditing(false);
                }}>
                {t("common.cancel")}
              </Button>
              <Button size="sm" onClick={save} disabled={pending}>
                {t("dash.saveLayout")}
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              {t("dash.editLayout")}
            </Button>
          )}
        </div>
      </div>
      {editing ? <span className="text-[13px] text-muted">{t("dash.editHint")}</span> : null}
      {error ? <span className="text-[13px] font-bold text-special">{error}</span> : null}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
        {cards.map((c, i) => {
          const items = rows.filter((r) => cardMatches(c, r));
          const groups = new Map<string, DashRow[]>();
          for (const r of items) groups.set(r.branch, [...(groups.get(r.branch) ?? []), r]);
          return (
            <Card key={c.id} className={cn("flex min-h-[200px] flex-col gap-3 !p-[18px]", editing && "outline-2 outline-offset-[-2px] outline-[#9DB8BE] outline-dashed")}>
              {editing ? (
                <div className="flex flex-col gap-2">
                  <input className={cn(inputCls, "!h-9 text-sm font-bold")} aria-label={t("dash.rename")} value={c.title ?? titleOf(c)} maxLength={80} onChange={(e) => update(c.id, { title: e.target.value })} />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-soft">{t("dash.showBy")}</span>
                    <select className={cn(inputCls, "!h-8 !w-auto !rounded-full !px-2 text-xs")} value={c.kind} onChange={(e) => update(c.id, { kind: e.target.value as CardKind, values: [] })}>
                      {CARD_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`dash.kind.${k}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {c.kind === "keyword" ? (
                    <input className={cn(inputCls, "!h-9 text-sm")} placeholder={t("dash.keywordPh")} value={c.values[0] ?? ""} maxLength={60} onChange={(e) => update(c.id, { values: e.target.value ? [e.target.value] : [] })} />
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {KIND_VALUES[c.kind].map((v) => {
                        const on = c.values.includes(v);
                        return (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={on}
                            onClick={() => update(c.id, { values: on ? c.values.filter((x) => x !== v) : [...c.values, v] })}
                            className={cn("min-h-8 cursor-pointer rounded-full px-3 text-xs font-bold", on ? "bg-brand text-white" : "bg-chip text-soft")}
                          >
                            {valueLabel(t, c.kind, v)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <Button variant="outline" size="sm" aria-label={`${t("dash.left")}: ${titleOf(c)}`} onClick={() => move(i, -1)} disabled={i === 0}>
                      ←
                    </Button>
                    <Button variant="outline" size="sm" aria-label={`${t("dash.right")}: ${titleOf(c)}`} onClick={() => move(i, 1)} disabled={i === cards.length - 1}>
                      →
                    </Button>
                    <Button variant="outline" size="sm" className="ml-auto !text-special" onClick={() => setCards((cs) => cs.filter((x) => x.id !== c.id))}>
                      {t("dash.delCard")}
                    </Button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setOpenId(c.id)} className="flex min-h-11 cursor-pointer items-start justify-between gap-2 text-left" aria-label={`${t("dash.openCard")}: ${titleOf(c)}`}>
                  <span className="flex flex-col">
                    <span className="text-[15px] font-extrabold">{titleOf(c)}</span>
                    <span className="text-xs text-muted">{filterOf(c)}</span>
                  </span>
                  <span className="text-sm font-extrabold text-muted">{items.length}</span>
                </button>
              )}
              {items.length === 0 ? <span className="text-[13px] text-muted">{t("common.none")}</span> : null}
              {[...groups].slice(0, 4).map(([branch, list]) => (
                <div key={branch} className="flex flex-col gap-1.5">
                  <span className="text-[11px] max-sm:text-xs font-extrabold tracking-wide text-muted uppercase">{branch}</span>
                  {list.slice(0, 3).map((r) => (
                    <CaseLine key={r.id} r={r} canOpen={canOpen} />
                  ))}
                </div>
              ))}
            </Card>
          );
        })}
      </div>

      {open ? (
        <Modal wide title={titleOf(open)} sub={`${openRows.length} ${t("dash.ongoing")} · ${filterOf(open)}`} onClose={() => setOpenId(null)}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              {(["special", "hard", "mild"] as const).map((s) => (
                <Pill key={s} tone={s}>
                  {t(`enums.severity.${s}`)} · {openRows.filter((r) => r.severity === s).length}
                </Pill>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead>
                  <tr className="text-xs text-muted">
                    {["thDate", "thPatient", "thComplaint", "thBranch", "thSev", "thStuck", "thOwner"].map((k) => (
                      <th key={k} className="border-b border-line px-2 py-2 font-bold">
                        {t(`dash.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {openRows.map((r) => (
                    <tr key={r.id} className="border-b border-[#EEF4F5] last:border-0">
                      <td className="px-2 py-2 whitespace-nowrap text-muted">{r.date}</td>
                      <td className="px-2 py-2 font-bold">{r.patient}</td>
                      <td className="px-2 py-2">
                        {canOpen ? (
                          <Link href={`/complaints/${r.code}`} className="text-brand">
                            {r.summary}
                          </Link>
                        ) : (
                          r.summary
                        )}
                      </td>
                      <td className="px-2 py-2">{r.branch}</td>
                      <td className="px-2 py-2">
                        <Pill tone={r.severity}>{t(`enums.severity.${r.severity}`)}</Pill>
                      </td>
                      <td className="px-2 py-2 text-soft">{r.stage}</td>
                      <td className="px-2 py-2">
                        <AvatarStack names={r.members} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {openRows.length === 0 ? <p className="m-0 py-3 text-sm text-muted">{t("dash.empty")}</p> : null}
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function CaseLine({ r, canOpen }: { r: DashRow; canOpen: boolean }) {
  const inner = (
    <>
      <span className="mt-1 h-2.5 w-2.5 flex-none rounded-full" style={{ background: SEVERITY_DOT[r.severity] }} />
      <span className="min-w-0 flex-1">
        <span className="text-muted">{r.date} · </span>
        <span className="font-bold">{r.patient}</span>
        <span className="text-soft"> · {r.summary}</span>
      </span>
      <AvatarStack names={r.members} />
    </>
  );
  const cls = "flex items-start gap-2 rounded-lg py-0.5 text-[13px]";
  return canOpen ? (
    <Link href={`/complaints/${r.code}`} className={cn(cls, "hover:bg-chip")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
