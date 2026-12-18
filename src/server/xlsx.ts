import writeExcelFile, { type Row } from "write-excel-file/node";

type CellValue = string | number | Date | null | undefined;

/** Excel rejects \ / ? * [ ] : in sheet names and anything over 31 characters. */
export function sheetName(name: string) {
  return name.replace(/[\\/?*[\]:]/g, "-").trim().slice(0, 31) || "Sheet1";
}

/** One-sheet .xlsx download. Text is always written as text (never as a formula). */
export async function xlsxResponse(fileName: string, sheet: string, header: string[], rows: CellValue[][]) {
  const data: Row[] = [
    header.map((value) => ({ value, fontWeight: "bold" as const })),
    ...rows.map((r) =>
      r.map((v) =>
        v === null || v === undefined || v === ""
          ? null
          : v instanceof Date
            ? { value: v, type: Date, format: "dd/mm/yyyy hh:mm" }
            : typeof v === "number"
              ? { value: v, type: Number }
              : { value: v, type: String },
      ),
    ),
  ];
  const buffer = await writeExcelFile(data, {
    sheet: sheetName(sheet),
    columns: header.map((h) => ({ width: Math.min(40, Math.max(12, h.length + 4)) })),
    stickyRowsCount: 1,
  }).toBuffer();
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const stamp = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
