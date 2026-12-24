export type BookProgress = { added: number; updated: number; left: number; error: string | null };

/**
 * Reads the connected survey spreadsheets from the browser. One call works for about 40 seconds; the
 * first time takes several, so calls are repeated while each one still gets further.
 */
export async function runWorkbookSync(mode: "auto" | "full" | "rest", onProgress?: (p: BookProgress) => void): Promise<BookProgress> {
  const sum: BookProgress = { added: 0, updated: 0, left: 0, error: null };
  let before = Infinity;
  for (let i = 0; i < 40; i++) {
    let r: BookProgress;
    try {
      const res = await fetch("/api/surveys/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: i ? "rest" : mode }) });
      r = await res.json();
    } catch {
      return { ...sum, error: "survey.sheetErrFetch" };
    }
    if (r.left === undefined) return { ...sum, error: r.error ?? "common.failed" };
    sum.added += r.added;
    sum.updated += r.updated;
    sum.left = r.left;
    sum.error = r.error;
    onProgress?.({ ...sum });
    if (r.error || !r.left || r.left >= before) break;
    before = r.left;
  }
  return sum;
}
