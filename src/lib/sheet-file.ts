import { parseCsv, type SheetInput } from "@/lib/sheet-import";

// Reads a spreadsheet the person picked, inside their browser. Only plain text cells go on to the assistant.
const MAX_FILE_BYTES = 5_000_000;
const clip = (rows: string[][]): string[][] => rows.slice(0, 400).map((r) => r.slice(0, 40).map((c) => c.slice(0, 300)));
const cellText = (v: unknown): string => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());

/** Throws an Error whose message can be shown as it is. */
export async function readSheetFile(file: File): Promise<SheetInput[]> {
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "Spreadsheet";
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is too large. Send sheets of up to 300 rows.");
  let sheets: SheetInput[];
  if (/\.(csv|txt)$/i.test(file.name)) sheets = [{ name, rows: parseCsv(await file.text()) }];
  else if (/\.xlsx$/i.test(file.name)) {
    const { default: readExcel } = await import("read-excel-file/browser"); // loaded only when a file is attached
    const book = await readExcel(file).catch(() => { throw new Error("This Excel file could not be opened. Save it again as .xlsx and retry."); });
    sheets = book.map((s) => ({ name: book.length > 1 ? `${name} – ${s.sheet}`.slice(0, 120) : name, rows: s.data.map((r) => r.map(cellText)) }));
  } else throw new Error("Attach an Excel file (.xlsx) or a .csv file. An old .xls file needs saving as .xlsx first.");
  const filled = sheets.map((s) => ({ name: s.name, rows: clip(s.rows) })).filter((s) => s.rows.some((r) => r.some(Boolean))).slice(0, 5);
  if (!filled.length) throw new Error("This file has no rows.");
  return filled;
}
