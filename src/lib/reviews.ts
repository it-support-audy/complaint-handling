/** Every bad review (1–3 stars) has to be balanced by this many good ones (4–5) in the same month. */
export const GOOD_PER_BAD = 10;

export const REVIEW_COLUMNS: { key: string; title: string; aliases: string[] }[] = [
  { key: "id", title: "Review ID", aliases: ["id", "reviewid", "id review"] },
  { key: "branch", title: "Cabang", aliases: ["branch", "lokasi", "location"] },
  { key: "author", title: "Nama", aliases: ["author", "reviewer", "pengirim", "nama pengulas"] },
  { key: "rating", title: "Bintang", aliases: ["rating", "stars", "star"] },
  { key: "text", title: "Ulasan", aliases: ["review", "comment", "teks", "text", "isi ulasan"] },
  { key: "date", title: "Tanggal", aliases: ["date", "waktu", "create time", "createtime"] },
  { key: "reply", title: "Balasan", aliases: ["reply", "balasan pemilik", "owner reply"] },
];

/** Google's limit for a reply, in bytes. */
export const MAX_REPLY_BYTES = 4096;

/** Parts of a template nobody filled in ("[CABANG]", "{nama}"): they must not end up on Google Maps. */
export const unfilled = (text: string) => text.match(/\[\s*\p{L}[^\]\n]{0,38}\]|\{\s*\p{L}[^}\n]{0,38}\}/gu) ?? [];

export const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

type ReplyFields = { reply: string | null; repliedById?: string | null; gbpLocation?: string | null; replyState?: string | null };

/**
 * Where a reply stands. "google": patients can see it. "unsent": written in the app, but Google does
 * not have it. "local": the branch is not connected to Google, so someone pastes it by hand.
 */
export function replyState(r: ReplyFields): "google" | "pending" | "rejected" | "unsent" | "local" | null {
  if (!r.reply) return null;
  if (r.replyState === "pending" || r.replyState === "rejected") return r.replyState;
  if (r.replyState || !r.repliedById) return "google";
  return r.gbpLocation ? "unsent" : "local";
}
/** The reviewer got no answer yet, although there is a text. */
export const replyOpen = (r: ReplyFields) => ["unsent", "rejected"].includes(replyState(r) ?? "");

export type ReviewStatus = "case" | "apr" | "noreply" | "replied" | "notext" | "acked" | "reported";

export function reviewStatus(r: {
  complaintId: string | null;
  text: string;
  ackAt: Date | string | null;
  appreciation: boolean;
  unidentified?: boolean;
  unidStatus?: string;
} & ReplyFields): ReviewStatus {
  if (r.complaintId) return "case";
  if (!r.text.trim()) return r.ackAt ? "acked" : "notext";
  if (r.appreciation) return "apr";
  if (r.reply && !replyOpen(r)) return "replied";
  // An unidentified review that was reported to Google (or has no owner) needs no reply any more.
  if (r.unidentified && (r.unidStatus === "rep" || r.unidStatus === "noowner")) return "reported";
  return "noreply";
}
