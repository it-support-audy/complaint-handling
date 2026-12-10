"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Pill } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import type { CaseSummary } from "@/db/schema";
import { summarizeCaseAction } from "@/server/actions/ai";

export type AiSummaryData = { content: CaseSummary; meta: string; newPosts: number } | null;

export function AiSummaryCard({ code, data }: { code: string; data: AiSummaryData }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const run = () =>
    start(async () => {
      const res = await summarizeCaseAction(code);
      if (!res.ok) return setError(t(res.error));
      setError("");
      router.refresh();
    });

  const section = (title: string, items: string[]) =>
    items.length ? (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{title}</span>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </div>
    ) : null;

  return (
    <Card className="flex flex-col gap-3 !p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-base font-extrabold">✨ {t("ai.title")}</h2>
        <Button size="sm" variant="outline" onClick={run} disabled={pending}>
          {pending ? t("ai.working") : data ? t("ai.refresh") : t("ai.create")}
        </Button>
      </div>
      {!data && !pending ? <span className="text-[13px] text-muted">{t("ai.empty")}</span> : null}
      {data ? (
        <>
          {data.newPosts > 0 ? (
            <Pill tone="warn" className="self-start">
              {t("ai.stale", { n: data.newPosts })}
            </Pill>
          ) : null}
          <p className="m-0 text-[13px] leading-relaxed">{data.content.overview}</p>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{t("ai.status")}</span>
            <p className="m-0 text-[13px]">{data.content.status}</p>
          </div>
          {section(t("ai.timeline"), data.content.timeline)}
          {section(t("ai.next"), data.content.nextSteps)}
          {section(t("ai.risks"), data.content.risks)}
          <span className="text-[11px] text-muted max-sm:text-xs">
            {data.meta} · {t("ai.disclaimer")}
          </span>
        </>
      ) : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
    </Card>
  );
}
