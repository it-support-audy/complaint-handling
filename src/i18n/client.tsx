"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Dict } from "./dict/id";
import { makeT, type Locale, type T } from "./shared";

const Ctx = createContext<{ locale: Locale; dict: Dict; t: T } | null>(null);

export function I18nProvider({ locale, dict, children }: { locale: Locale; dict: Dict; children: ReactNode }) {
  const value = useMemo(() => ({ locale, dict, t: makeT(dict) }), [locale, dict]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}
