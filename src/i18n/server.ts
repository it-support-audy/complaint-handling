import { cache } from "react";
import { cookies } from "next/headers";
import idDict from "./dict/id";
import enDict from "./dict/en";
import { LOCALE_COOKIE, makeT, type Locale } from "./shared";

export const getLocale = cache(async (): Promise<Locale> => {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return value === "en" ? "en" : "id";
});

export const getDict = cache(async () => ((await getLocale()) === "en" ? enDict : idDict));

export const getI18n = cache(async () => {
  const [locale, dict] = await Promise.all([getLocale(), getDict()]);
  return { locale, dict, t: makeT(dict) };
});
