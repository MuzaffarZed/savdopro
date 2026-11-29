import { saveExportBlob } from "./native-bridge";

export function toCSV(rows: Array<Record<string, unknown>>, headers?: string[]): string {
  if (rows.length === 0) return "";
  const cols = headers ?? Object.keys(rows[0]);
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => escape(r[c])).join(","))].join("\n");
}

export async function downloadCSV(filename: string, rows: Array<Record<string, unknown>>, headers?: string[]): Promise<boolean> {
  const csv = toCSV(rows, headers);
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const ok = await saveExportBlob(blob, filename, "text/csv");
  if (!ok) {
    throw new Error("CSV faylini saqlab bo'lmadi");
  }
  return true;
}
