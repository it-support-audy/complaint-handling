import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { chatWebhook } from "./integrations";

const { users } = schema;

/**
 * Pings to Google Chat through an incoming webhook of one Chat space. Optional: the webhook is
 * pasted in Master data › Google integrations (or GOOGLE_CHAT_WEBHOOK_URL); without one nothing
 * is sent and nothing fails (the ping still lands in Pings).
 *
 * A webhook can only @mention someone by their numeric Google Chat user ID (`<users/123…>`), not
 * by e-mail, so the ID is kept per user (Users › Google Chat ID). Without it the name is shown in
 * bold and nobody gets a mention notification. The person must be a member of the space.
 */
export async function gchatEnabled() {
  return Boolean(await chatWebhook());
}

/**
 * Text written by people goes into Chat markup: angle brackets are swapped for look-alikes so a
 * message cannot @mention others (e.g. `<users/all>`) or inject links, and markup characters are
 * left as they are.
 */
const plain = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");
const oneLine = (s: string) => plain(s.replace(/\s+/g, " ").trim());

export type ChatPing = {
  actorName: string;
  targetIds: string[];
  note: string | null;
  /** The case the ping is about, if any. */
  complaint?: { code: string; summary: string } | null;
  /** Called into the case (not a member yet) rather than pinged. */
  invite?: boolean;
};

/** Posts one message for a ping. Best effort: errors are logged, never thrown. */
export async function sendChatPing(p: ChatPing) {
  if (!p.targetIds.length) return;
  try {
    const webhook = await chatWebhook();
    if (!webhook) return;
    const people = await db
      .select({ name: users.name, gchatUserId: users.gchatUserId })
      .from(users)
      .where(inArray(users.id, p.targetIds));
    if (!people.length) return;
    const who = people
      .map((u) => (u.gchatUserId && /^\d{5,30}$/.test(u.gchatUserId) ? `<users/${u.gchatUserId}>` : `*${oneLine(u.name)}*`))
      .join(", ");
    const base = (process.env.APP_URL ?? "").replace(/\/+$/, "");
    const c = p.complaint;
    const lines = [
      `🔔 *${oneLine(p.actorName)}* ${p.invite ? "mengajak" : "mem-ping"} ${who}${p.invite ? " bergabung ke kasus" : ""}`,
      ...(p.note ? [`💬 ${plain(p.note.trim().split(/\r?\n/).slice(0, 15).join("\n"))}`] : []),
      ...(c ? [`${c.code} · ${oneLine(c.summary).slice(0, 160)}`] : []),
      ...(base ? [c ? `${base}/complaints/${c.code}` : `${base}/pings`] : []),
    ];
    const url = new URL(webhook);
    // Pings about one case are grouped in one thread of the space.
    if (c) url.searchParams.set("messageReplyOption", "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD");
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ text: lines.join("\n").slice(0, 4000), ...(c ? { thread: { threadKey: `complaint-${c.code}` } } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[gchat] ping failed: HTTP ${res.status}`, (await res.text()).slice(0, 300));
  } catch (err) {
    console.error("[gchat] ping failed", err instanceof Error ? err.message : err);
  }
}
