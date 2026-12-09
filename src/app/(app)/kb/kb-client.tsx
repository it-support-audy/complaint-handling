"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ErrorNote, Field, Modal, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { KB_CATS } from "@/lib/kb";
import { deleteArticleAction, saveArticleAction, type ArticleInput } from "@/server/actions/kb";

type Article = { id?: string; category: (typeof KB_CATS)[number]; title: string; body: string; link: string; pinned: boolean };

export function ArticleEditor({ article, label }: { article?: Article; label?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Article>(article ?? { category: "sop", title: "", body: "", link: "", pinned: false });
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();
  return (
    <>
      <button type="button" className={btnCls(article ? "ghost" : "primary", article ? "sm" : "md")} onClick={() => (setF(article ?? f), setOpen(true))}>
        {label ?? t("kb.newDoc")}
      </button>
      {open ? (
        <Modal title={article ? t("kb.editDoc") : t("kb.newDoc")} onClose={() => setOpen(false)} wide>
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
              <Field label={t("kb.category")} required>
                <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Article["category"] })}>
                  {KB_CATS.map((c) => (
                    <option key={c} value={c}>
                      {t(`kb.cat.${c}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("kb.docTitle")} required>
                <input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
              </Field>
            </div>
            <Field label={t("kb.body")}>
              <textarea className={cn(inputCls, "!h-64 py-2")} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
            </Field>
            <Field label={t("kb.link")} hint={t("kb.linkHint")}>
              <input className={inputCls} type="url" placeholder="https://" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} />
            </Field>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />
              {t("kb.pin")}
            </label>
            {err ? <ErrorNote>{err}</ErrorNote> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={btnCls("ghost")} onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={btnCls("primary")}
                disabled={busy || f.title.trim().length < 2}
                onClick={() =>
                  start(async () => {
                    const res = await saveArticleAction(f as ArticleInput);
                    if (!res.ok) return setErr(t(res.error));
                    setOpen(false);
                    router.push(`/kb?a=${res.id}`);
                    router.refresh();
                  })
                }
              >
                {t("common.save")}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function ArticleActions({ article, canEdit, canDelete }: { article: Article & { id: string }; canEdit: boolean; canDelete: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [copied, setCopied] = useState<"link" | "text" | null>(null);
  const copy = async (what: "link" | "text") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? `${location.origin}/kb?a=${article.id}` : article.body);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className={btnCls("ghost", "sm")} onClick={() => copy("link")}>
        {copied === "link" ? t("perf.copied") : t("kb.copyLink")}
      </button>
      {article.body ? (
        <button type="button" className={btnCls("ghost", "sm")} onClick={() => copy("text")}>
          {copied === "text" ? t("perf.copied") : t("kb.copyText")}
        </button>
      ) : null}
      {canEdit ? <ArticleEditor key={article.id} article={article} label={t("common.edit")} /> : null}
      {canDelete ? (
        <button
          type="button"
          className={btnCls("ghost", "sm")}
          disabled={busy}
          onClick={() => {
            if (!window.confirm(t("kb.confirmDelete"))) return;
            start(async () => {
              await deleteArticleAction(article.id);
              router.push("/kb");
              router.refresh();
            });
          }}
        >
          {t("common.delete")}
        </button>
      ) : null}
    </div>
  );
}
