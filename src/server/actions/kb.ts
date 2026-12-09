"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { KB_CATS } from "@/lib/kb";
import { audit, guarded, type ActionResult } from "@/server/guard";
import { actionUser } from "@/server/session";

const { kbArticles } = schema;

const articleSchema = z.object({
  id: z.uuid().optional(),
  category: z.enum(KB_CATS),
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().max(20_000),
  link: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(500)]),
  pinned: z.boolean(),
});
export type ArticleInput = z.input<typeof articleSchema>;

export async function saveArticleAction(input: ArticleInput): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const v = articleSchema.parse(input);
    const me = await actionUser("kb", v.id ? "E" : "C");
    const values = { category: v.category, title: v.title, body: v.body, link: v.link || null, pinned: v.pinned, updatedById: me.id, updatedAt: new Date() };
    let id = v.id;
    if (id) await db.update(kbArticles).set(values).where(eq(kbArticles.id, id));
    else id = (await db.insert(kbArticles).values({ ...values, createdById: me.id }).returning({ id: kbArticles.id }))[0].id;
    await audit(me, v.id ? "update" : "create", "kb", id, { title: v.title });
    revalidatePath("/kb");
    return { ok: true, id };
  });
}

export async function deleteArticleAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("kb", "D");
    await db.delete(kbArticles).where(eq(kbArticles.id, z.uuid().parse(id)));
    await audit(me, "delete", "kb", id);
    revalidatePath("/kb");
    return { ok: true };
  });
}
