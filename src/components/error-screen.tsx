"use client";

import { useEffect } from "react";
import { useI18n } from "@/i18n/client";
import { Button, Card } from "./ui";

/** The code Next.js gives a server error; the same number is in the Vercel logs. */
export const errorCode = (error: unknown) => (error && typeof error === "object" && "digest" in error ? String(error.digest) : "");

/** Shown in place of a page that failed, instead of the bare English screen of Next.js. */
export function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useI18n();
  const code = errorCode(error);
  useEffect(() => console.error(error), [error]);
  return (
    <Card role="alert" className="mx-auto mt-[12vh] flex w-full max-w-[460px] flex-col items-start gap-3 !p-7">
      <h1 className="m-0 text-xl font-extrabold">{t("common.errTitle")}</h1>
      <p className="m-0 text-sm text-soft">{t("common.errText")}</p>
      <Button onClick={retry}>{t("common.errRetry")}</Button>
      {code ? <span className="text-xs text-muted">{t("common.errCode", { code })}</span> : null}
    </Card>
  );
}
