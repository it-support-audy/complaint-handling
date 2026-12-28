/** Small CSV reader/writer (RFC 4180 quoting; comma or semicolon separated). */

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.slice(0, src.indexOf("\n") === -1 ? undefined : src.indexOf("\n"));
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Header-matching key: lower case, letters and digits only. */
export const headerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Cells starting with = + - @ are prefixed so spreadsheet apps never run them as formulas. */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export function toCsv(rows: (string | number | null | undefined)[][]) {
  return (
    "\uFEFF" +
    rows
      .map((r) =>
        r
          .map((v) => {
            const s = v === null || v === undefined ? "" : typeof v === "number" ? String(v) : safe(v);
            return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(","),
      )
      .join("\r\n")
  );
}

export function csvResponse(fileName: string, rows: (string | number | null | undefined)[][]) {
  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export type DayOrder = "dmy" | "mdy";
/**
 * 12/1/2026 is 12 January, or 1 December in a sheet with US settings. One date with a number above 12
 * tells which of the two a whole column uses; without one it is day first, as in Indonesia.
 */
export function dayOrder(cells: string[]): DayOrder {
  const parts = cells.flatMap((c) => {
    const m = c.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/);
    return m ? [[Number(m[1]), Number(m[2])]] : [];
  });
  return !parts.some(([a]) => a > 12) && parts.some(([, b]) => b > 12) ? "mdy" : "dmy";
}

/** Parse a date cell: 2026-11-28, 28/11/2026, 28/11/2026 14:05:00 or 11/28/2026 (when day > 12 is impossible). */
export function parseDateCell(v: string, order: DayOrder = "dmy"): Date | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T${(m[4] ?? "0").padStart(2, "0")}:${m[5] ?? "00"}:${m[6] ?? "00"}+07:00`);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ ,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (m) {
    let [d, mo] = order === "mdy" ? [Number(m[2]), Number(m[1])] : [Number(m[1]), Number(m[2])];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const pad = (n: number | string) => String(n).padStart(2, "0");
    return new Date(`${m[3]}-${pad(mo)}-${pad(d)}T${pad(m[4] ?? 0)}:${m[5] ?? "00"}:${m[6] ?? "00"}+07:00`);
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}
