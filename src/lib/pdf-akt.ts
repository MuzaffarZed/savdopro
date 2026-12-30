import { fmtMoney, fmtDate, localDateISO } from "@/lib/format";
import { isAndroidNativeApp, saveExportBlob } from "@/lib/native-bridge";
import { normalizePdfText } from "@/lib/pdf-report";

export interface AktRow {
  date: string;
  type: "sale" | "payment";
  description: string;
  debit: number; // sale (qarz +)
  credit: number; // payment (qarz -)
  balance: number;
}

export async function generateAkt(opts: {
  shopName: string;
  customerName: string;
  customerPhone?: string | null;
  fromDate?: string;
  toDate?: string;
  rows: AktRow[];
  finalBalance: number;
  returnBlob?: boolean;
}): Promise<{ blob: Blob; filename: string } | void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;

  doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(15, 23, 42);
  doc.text("AKT-SVERKA (SOLISHTIRMA DALOLATNOMASI)", pageWidth / 2, 14, { align: "center" });

  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(71, 85, 105);
  doc.text(normalizePdfText(opts.shopName), pageWidth / 2, 20, { align: "center" });

  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(15, 23, 42);
  doc.text(`Mijoz: ${normalizePdfText(opts.customerName)}`, marginX, 29);
  doc.setFont("helvetica", "normal").setFontSize(9);
  if (opts.customerPhone) {
    doc.text(`Tel: ${normalizePdfText(opts.customerPhone)}`, pageWidth - marginX, 29, { align: "right" });
  }
  doc.text(
    normalizePdfText(`Davr: ${opts.fromDate ?? "-"}  -  ${opts.toDate ?? localDateISO()}`),
    marginX,
    35
  );

  const totalDebit = opts.rows.reduce((s, r) => s + (r.debit || 0), 0);
  const totalCredit = opts.rows.reduce((s, r) => s + (r.credit || 0), 0);

  autoTable(doc, {
    startY: 40,
    theme: "grid",
    head: [["#", "Sana", "Operatsiya", "Debit (+)", "Kredit (-)", "Qoldiq"]],
    body: opts.rows.map((r, i) => [
      String(i + 1),
      normalizePdfText(fmtDate(r.date)),
      normalizePdfText(r.description),
      r.debit > 0 ? normalizePdfText(fmtMoney(r.debit)) : "",
      r.credit > 0 ? normalizePdfText(fmtMoney(r.credit)) : "",
      normalizePdfText(fmtMoney(r.balance)),
    ]),
    foot: [
      [
        "",
        "JAMI",
        `${opts.rows.length} ta amal`,
        normalizePdfText(fmtMoney(totalDebit)),
        normalizePdfText(fmtMoney(totalCredit)),
        normalizePdfText(fmtMoney(opts.finalBalance)),
      ],
    ],
    styles: {
      font: "helvetica",
      fontSize: 8.2,
      cellPadding: 1.8,
      lineWidth: 0.2,
      lineColor: [110, 118, 129],
      textColor: [20, 24, 31],
    },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [24, 30, 41], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { top: 14, left: marginX, right: marginX, bottom: 14 },
    showFoot: "lastPage",
    columnStyles: {
      0: { cellWidth: 8, halign: "center" },
      1: { cellWidth: 28 },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right", fontStyle: "bold" },
    },
    didDrawPage: () => {
      const pCount = doc.getNumberOfPages();
      const cur = doc.getCurrentPageInfo().pageNumber;
      doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(120);
      doc.text("Dasturchi: MuzaffarZed", marginX, pageHeight - 6);
      doc.text(`${cur} / ${pCount}`, pageWidth - marginX, pageHeight - 6, { align: "right" });
    },
  });

const finalYRaw = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 60) + 10;
  let finalY = finalYRaw;
  if (finalY + 26 > pageHeight) {
    doc.addPage();
    finalY = 24;
  }
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(15, 23, 42);
  doc.text(`Joriy balans: ${normalizePdfText(fmtMoney(opts.finalBalance))}`, pageWidth - marginX, finalY, {
    align: "right",
  });

  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(60);
  doc.text("Sotuvchi imzosi: ____________________", marginX, finalY + 12);
  doc.text("Mijoz imzosi: ____________________", pageWidth - marginX, finalY + 12, { align: "right" });

  const fname = `akt-sverka-${normalizePdfText(opts.customerName).replace(/[^a-z0-9]/gi, "_")}-${localDateISO()}.pdf`;
  const blob = doc.output("blob");
  if (opts.returnBlob) {
    return { blob, filename: fname };
  }
  if (isAndroidNativeApp()) {
    const ok = await saveExportBlob(blob, fname, "application/pdf");
    if (!ok) throw new Error("Akt PDF saqlanmadi");
    return;
  }
  doc.save(fname);
}
