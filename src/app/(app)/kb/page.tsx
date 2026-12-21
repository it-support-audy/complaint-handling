import Link from "next/link";
import { asc, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { Card, PageHeader, cn } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { can } from "@/lib/rbac";
import { requirePermission } from "@/server/session";
import { KB_CATS } from "@/lib/kb";
import { ArticleActions, ArticleEditor } from "./kb-client";

const ICON: Record<string, [string, string]> = {
  sop: ["S", "bg-ok-soft text-ok"],
  tpl: ["T", "bg-mild-soft text-mild"],
  script: ["P", "bg-warn-soft text-warn"],
  policy: ["K", "bg-[#ECE6FB] text-[#5B3FA0]"],
  file: ["F", "bg-hard-soft text-hard"],
};

export default async function KbPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("kb");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const perms = user.role.permissions;
  const { kbArticles, users } = schema;
  const editor = alias(users, "editor");
  const all = await db
    .select({
      id: kbArticles.id,
      category: kbArticles.category,
      title: kbArticles.title,
      body: kbArticles.body,
      link: kbArticles.link,
      pinned: kbArticles.pinned,
      updatedAt: kbArticles.updatedAt,
      author: users.name,
      editor: editor.name,
    })
    .from(kbArticles)
    .innerJoin(users, eq(users.id, kbArticles.createdById))
    .leftJoin(editor, eq(editor.id, kbArticles.updatedById))
    .orderBy(desc(kbArticles.pinned), asc(kbArticles.title));
  const cat = KB_CATS.find((c) => c === sp.cat);
  const q = (sp.q ?? "").trim().toLowerCase();
  const list = all.filter((a) => (!cat || a.category === cat) && (!q || a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q)));
  const cur = all.find((a) => a.id === sp.a) ?? list[0];
  const href = (extra: Record<string, string | undefined>) =>
    "/kb?" + new URLSearchParams(Object.entries({ cat, q: q || undefined, ...extra }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const board = all.filter((a) => a.pinned);
  return (
    <>
      <PageHeader
        title={t("kb.title")}
        sub={t("kb.sub")}
        tools={
          <>
            {can(perms, "kb", "C") ? <ArticleEditor /> : null}
            <HeaderTools />
          </>
        }
      />

      {can(perms, "kbBoard", "V") && board.length ? (
        <Card className="flex flex-col gap-2 !bg-[#FFF8E6]">
          <h2 className="m-0 text-sm font-extrabold tracking-wide text-warn uppercase">{t("kb.board")}</h2>
          {board.map((b) => (
            <div key={b.id} className="flex flex-wrap items-baseline gap-2 text-[13px]">
              <span className="font-bold">{b.title}</span>
              <span className="min-w-0 flex-1 truncate text-soft">{b.body.split("\n")[0]}</span>
              <Link href={href({ a: b.id })} className="font-bold text-brand-dark hover:underline">
                {t("kb.read")}
              </Link>
            </div>
          ))}
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="flex flex-col gap-3">
          <form action="/kb" className="flex">
            {cat ? <input type="hidden" name="cat" value={cat} /> : null}
            <input name="q" defaultValue={q} placeholder={t("kb.search")} aria-label={t("kb.search")} className="h-11 w-full rounded-full border border-line-strong bg-white px-4 text-sm" />
          </form>
          <div className="flex flex-wrap gap-1.5">
            {[undefined, ...KB_CATS].map((c) => (
              <Link key={c ?? "all"} href={href({ cat: c })} className={cn("inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-xs font-bold sm:min-h-0", cat === c ? "bg-brand text-white" : "bg-chip text-soft")}>
                {c ? t(`kb.cat.${c}`) : t("reviews.all")} · {all.filter((a) => !c || a.category === c).length}
              </Link>
            ))}
          </div>
          {list.length ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {list.map((a) => (
                <li key={a.id}>
                  <Link href={href({ a: a.id })} className={cn("flex items-center gap-2.5 rounded-xl px-2.5 py-2", cur?.id === a.id ? "bg-brand-soft" : "hover:bg-chip")}>
                    <span className={cn("flex h-8 w-8 flex-none items-center justify-center rounded-lg text-xs font-extrabold", ICON[a.category][1])}>{ICON[a.category][0]}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[13px] font-bold">{a.title}</span>
                      <span className="truncate text-xs text-muted">
                        {t(`kb.cat.${a.category}`)} · {a.editor ?? a.author}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted">{t("kb.none")}</p>
          )}
        </Card>
        <Card className="flex flex-col gap-3">
          {cur ? (
            <>
              <div className="flex flex-wrap items-start gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{t(`kb.cat.${cur.category}`)}</span>
                  <h2 className="m-0 text-xl font-extrabold">{cur.title}</h2>
                  <span className="text-xs text-muted">
                    {cur.editor ?? cur.author} · {fmtDate(cur.updatedAt, locale)}
                  </span>
                </div>
                <ArticleActions
                  article={{ id: cur.id, category: cur.category, title: cur.title, body: cur.body, link: cur.link ?? "", pinned: cur.pinned }}
                  canEdit={can(perms, "kb", "E")}
                  canDelete={can(perms, "kb", "D")}
                />
              </div>
              {cur.body ? <div className="text-sm leading-relaxed whitespace-pre-wrap">{cur.body}</div> : null}
              {cur.link ? (
                <a href={cur.link} target="_blank" rel="noopener noreferrer" className="self-start text-sm font-bold text-brand-dark underline">
                  {t("kb.openFile")}
                </a>
              ) : null}
            </>
          ) : (
            <p className="m-0 text-sm text-muted">{t("kb.none")}</p>
          )}
        </Card>
      </div>
    </>
  );
}
