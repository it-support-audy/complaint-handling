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

export type ReviewStatus = "case" | "apr" | "noreply" | "replied" | "notext" | "acked" | "reported";

export function reviewStatus(r: {
  complaintId: string | null;
  text: string;
  ackAt: Date | string | null;
  appreciation: boolean;
  reply: string | null;
  unidentified?: boolean;
  unidStatus?: string;
}): ReviewStatus {
  if (r.complaintId) return "case";
  if (!r.text.trim()) return r.ackAt ? "acked" : "notext";
  if (r.appreciation) return "apr";
  if (r.reply) return "replied";
  // An unidentified review that was reported to Google (or has no owner) needs no reply any more.
  if (r.unidentified && (r.unidStatus === "rep" || r.unidStatus === "noowner")) return "reported";
  return "noreply";
}
