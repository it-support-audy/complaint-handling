"use client";

import { useActionState } from "react";
import { loginAction, type LoginState } from "@/server/actions/app";
import { useI18n } from "@/i18n/client";
import { btnCls, ErrorNote, Field, inputCls } from "@/components/ui";

export function LoginForm() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-extrabold">{t("login.title")}</h1>
        <p className="m-0 text-sm text-muted">{t("login.sub")}</p>
      </div>
      <Field label={t("common.email")}>
        <input name="email" type="email" autoComplete="username" required className={inputCls} />
      </Field>
      <Field label={t("common.password")}>
        <input name="password" type="password" autoComplete="current-password" required className={inputCls} />
      </Field>
      {state.error ? <ErrorNote>{t(state.error === "locked" ? "login.locked" : "login.invalid")}</ErrorNote> : null}
      <button type="submit" disabled={pending} className={btnCls("primary")}>
        {t("login.submit")}
      </button>
    </form>
  );
}
