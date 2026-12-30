import type jsPDF from "jspdf";
import { fmtMoney } from "@/lib/format";
import { isAndroidNativeApp, saveExportBlob } from "@/lib/native-bridge";
import { cyrillicToLatinDisplay } from "@/lib/search-utils";

export interface PdfReportColumn {
  header: string;
  key: string;
  align?: "left" | "right" | "center";
  money?: boolean;
  /** Numeric column rendered as a number with thousands separator. */
  number?: boolean;
  /** Percent column — averaged in the totals row. */
  percent?: boolean;
  /** Exclude this column from the totals row aggregation. */
  noTotal?: boolean;
  /** Optional explicit text override for the totals/footer cell (e.g. mixed kg + dona totals). */
  footerText?: string;
  /** Semantic group for grid styling & column sizing in ledger PDF mode. */
  columnGroup?: "index" | "customer" | "product" | "finance";
}

export interface PdfKpi {
  label: string;
  value: string;
  tone?: "default" | "success" | "warning" | "danger";
}

export interface PdfChart {
  title: string;
  /** Array of numeric points used to draw a sparkline / bar chart. */
  series: Array<{ label?: string; value: number }>;
  type?: "line" | "bar";
}

export interface PdfLedgerExpenseLine {
  category: string;
  amount: number;
  note?: string | null;
  workerName?: string | null;
}

export interface PdfLedgerSettlement {
  naqdTotal: number;
  companyTotal: number;
  personalTotal: number;
  cashRefundsTotal?: number;
  netCashReady: number;
  companyItems?: PdfLedgerExpenseLine[];
  personalItems?: PdfLedgerExpenseLine[];
}

export interface PdfReportOptions {
  title: string;
  subtitle?: string;
  columns: PdfReportColumn[];
  rows: Array<Record<string, unknown>>;
  filename: string;
  /** Optional KPI cards rendered above the table (standard) or compact strip (ledger). */
  kpis?: PdfKpi[];
  /** Optional chart rendered between KPIs and the table. */
  chart?: PdfChart;
  /** Force orientation. Default: auto — portrait on mobile/few cols. */
  orientation?: "portrait" | "landscape" | "auto";
  /** Layout preset: "ledger" maximizes rows & columns per A4 sheet with crisp grid borders & smart vertical headers. */
  layout?: "standard" | "ledger";
  /** Open the PDF in a new tab after generating. Default: true. */
  openAfter?: boolean;
  /** If true, returns the generated jsPDF blob/doc without triggering download (used by automated verification). */
  dryRun?: boolean;
  /** Prominent date label printed large at top of ledger sheet. */
  ledgerHeaderDate?: string;
  /** Prominent worker name printed large at top of ledger sheet. */
  ledgerWorkerName?: string;
  /** Auto-calculated cash & expense summary lines at bottom of ledger sheet. */
  ledgerSettlementLines?: string[];
  /** Structured high-visibility cash & expense settlement panel at bottom of ledger sheet. */
  ledgerSettlement?: PdfLedgerSettlement;
}

export function normalizePdfText(val: unknown): string {
  if (val === null || val === undefined) return "";
  return cyrillicToLatinDisplay(String(val))
    .replace(/№/g, "#")
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/[‘’`ʼʻ]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[ğĞ]/g, (m) => (m === "ğ" ? "g'" : "G'"))
    .replace(/[şŞ]/g, (m) => (m === "ş" ? "sh" : "Sh"))
    .replace(/[–—]/g, "-")
    .replace(/\u2026/g, "...");
}

function fmtLedgerMoney(val: number): string {
  const rounded = Math.round(Number.isFinite(val) ? val : 0);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(rounded);
}

const TONE_FILL: Record<NonNullable<PdfKpi["tone"]>, [number, number, number]> = {
  default: [241, 245, 249],
  success: [220, 252, 231],
  warning: [254, 243, 199],
  danger: [254, 226, 226],
};
const TONE_TEXT: Record<NonNullable<PdfKpi["tone"]>, [number, number, number]> = {
  default: [30, 41, 59],
  success: [22, 101, 52],
  warning: [146, 64, 14],
  danger: [153, 27, 27],
};

function drawKpis(doc: jsPDF, kpis: PdfKpi[], x: number, y: number, width: number): number {
  if (!kpis.length) return y;
  const gap = 3;
  const perRow = width < 120 ? 2 : kpis.length <= 3 ? kpis.length : Math.min(4, kpis.length);
  const cardW = (width - gap * (perRow - 1)) / perRow;
  const cardH = 14;
  let cx = x,
    cy = y;
  kpis.forEach((k, i) => {
    const tone = k.tone ?? "default";
    const [fr, fg, fb] = TONE_FILL[tone];
    const [tr, tg, tb] = TONE_TEXT[tone];
    doc.setFillColor(fr, fg, fb);
    doc.roundedRect(cx, cy, cardW, cardH, 1.5, 1.5, "F");
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(95);
    doc.text(normalizePdfText(k.label), cx + 2.5, cy + 4.5);
    doc.setFont("helvetica", "bold").setFontSize(9.5).setTextColor(tr, tg, tb);
    doc.text(normalizePdfText(k.value), cx + 2.5, cy + 10.5, { maxWidth: cardW - 5 });
    if ((i + 1) % perRow === 0) {
      cx = x;
      cy += cardH + gap;
    } else {
      cx += cardW + gap;
    }
  });
  const rows = Math.ceil(kpis.length / perRow);
  return y + rows * (cardH + gap);
}

function drawChart(doc: jsPDF, chart: PdfChart, x: number, y: number, width: number, height = 34): number {
  if (!chart.series.length) return y;
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(40);
  doc.text(normalizePdfText(chart.title), x, y + 4);
  const top = y + 7;
  const bottom = y + height;
  const innerH = bottom - top;
  doc.setDrawColor(210);
  doc.roundedRect(x, top, width, innerH, 1.2, 1.2);

  const values = chart.series.map((p) => p.value);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const pad = 3;
  const innerW = width - pad * 2;
  const usableH = innerH - pad * 2;

  if (chart.type === "bar") {
    const barGap = 1.5;
    const barW = (innerW - barGap * (values.length - 1)) / values.length;
    doc.setFillColor(59, 130, 246);
    values.forEach((v, i) => {
      const h = ((v - min) / range) * usableH;
      const bx = x + pad + i * (barW + barGap);
      const by = bottom - pad - h;
      doc.rect(bx, by, Math.max(barW, 0.5), Math.max(h, 0.5), "F");
    });
  } else {
    doc.setDrawColor(59, 130, 246);
    doc.setLineWidth(0.5);
    let prevX = 0,
      prevY = 0;
    values.forEach((v, i) => {
      const px = x + pad + (values.length === 1 ? innerW / 2 : (innerW * i) / (values.length - 1));
      const py = bottom - pad - ((v - min) / range) * usableH;
      if (i > 0) doc.line(prevX, prevY, px, py);
      prevX = px;
      prevY = py;
    });
    doc.setLineWidth(0.2);
  }
  return bottom + 3;
}

function productGroupPrefix(header: string): string {
  const clean = normalizePdfText(header).split("\n")[0].trim().toLowerCase();
  return clean.split(/\s+/)[0] || clean;
}

function buildLedgerColumnStyles(
  columns: PdfReportColumn[],
  usableWidth: number
): {
  colStyles: Record<number, { halign?: "left" | "right" | "center"; cellWidth?: number }>;
  fontSize: number;
  headFontSize: number;
  rotateProductHeaders: boolean;
  padH: number;
} {
  const prodCount = columns.filter((c) => c.columnGroup === "product").length;
  const finCount = columns.filter((c) => c.columnGroup === "finance").length;

  // Automatically rotate product headers 90° whenever >= 16 product columns exist
  // so 20-38 columns fit comfortably on ONE A4 landscape width (~5.0-7.5mm each)!
  const rotateProductHeaders = prodCount >= 16;

  let fontSize = 7.6;
  let headFontSize = 7.0;
  let padH = 0.9;
  let idxW = 6.5;
  let custW = 38;
  let finEach = 16.5;

  if (prodCount >= 30) {
    fontSize = 5.6;
    headFontSize = 5.6;
    padH = 0.35;
    idxW = 5.0;
    custW = 26.5;
    finEach = 11.4;
  } else if (prodCount >= 22) {
    fontSize = 6.1;
    headFontSize = 6.0;
    padH = 0.5;
    idxW = 5.5;
    custW = 30.0;
    finEach = 12.6;
  } else if (prodCount >= 16) {
    fontSize = 6.6;
    headFontSize = 6.3;
    padH = 0.65;
    idxW = 5.8;
    custW = 33.0;
    finEach = 14.0;
  } else if (prodCount >= 12) {
    fontSize = 7.1;
    headFontSize = 6.6;
    padH = 0.8;
    idxW = 6.0;
    custW = 36.0;
    finEach = 15.2;
  }

  const fixedUsed = idxW + custW + finCount * finEach;
  const remForProducts = Math.max(usableWidth - fixedUsed, prodCount * 4.5);
  const prodEach = prodCount > 0 ? Math.min(20, Math.max(4.6, remForProducts / prodCount)) : 12;

  // Normalize total width to fit cleanly within usableWidth without horizontal overflow
  const rawTotal = idxW + custW + prodCount * prodEach + finCount * finEach;
  const scale = rawTotal > usableWidth ? usableWidth / rawTotal : 1;

  const colStyles: Record<number, { halign?: "left" | "right" | "center"; cellWidth?: number }> = {};
  columns.forEach((c, i) => {
    let w: number | undefined;
    if (c.columnGroup === "index") w = idxW * scale;
    else if (c.columnGroup === "customer") w = custW * scale;
    else if (c.columnGroup === "product") w = prodEach * scale;
    else if (c.columnGroup === "finance") w = finEach * scale;

    colStyles[i] = {
      halign: c.align ?? (c.money || c.percent || c.number ? "right" : "left"),
      ...(w ? { cellWidth: Math.floor(w * 10) / 10 } : {}),
    };
  });

  return { colStyles, fontSize, headFontSize, rotateProductHeaders, padH };
}

export async function buildPdfDocument(opts: PdfReportOptions) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const isLedger = opts.layout === "ledger";
  const isMobile = typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 768px)").matches;
  const orientation =
    opts.orientation && opts.orientation !== "auto"
      ? opts.orientation
      : isLedger || opts.columns.length > 6
        ? "landscape"
        : isMobile || opts.columns.length <= 4
          ? "portrait"
          : "landscape";

  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const generatedAt = normalizePdfText(new Date().toLocaleString("uz-UZ"));

  const prodCount = opts.columns.filter((c) => c.columnGroup === "product").length;
  const marginX = isLedger ? (prodCount >= 22 ? 3.5 : 4.5) : 8;
  const usableWidth = pageWidth - marginX * 2;
  const headerHeight = isLedger ? 10.5 : opts.subtitle ? 26 : 20;
  const bottomMargin = isLedger ? 9 : 12;

  let cursorY = headerHeight + (isLedger ? 0.5 : 2);
  if (!isLedger && opts.kpis && opts.kpis.length) {
    cursorY = drawKpis(doc, opts.kpis, marginX, cursorY, usableWidth) + 2;
  }
  if (!isLedger && opts.chart && opts.chart.series.length) {
    cursorY = drawChart(doc, opts.chart, marginX, cursorY, usableWidth) + 2;
  }

  const rowCount = opts.rows.length;
  const ledgerCfg = isLedger ? buildLedgerColumnStyles(opts.columns, usableWidth) : null;
  const rotateHeaders = Boolean(ledgerCfg?.rotateProductHeaders);

  const padV = isLedger
    ? prodCount >= 28 || rowCount >= 27
      ? 0.68
      : rowCount <= 16
        ? 1.45
        : 1.05
    : 1.4;
  const padH = ledgerCfg ? ledgerCfg.padH : 1.4;

  const baseFontSize = ledgerCfg ? ledgerCfg.fontSize : isMobile ? 7.4 : 8;
  const headFontSize = ledgerCfg ? ledgerCfg.headFontSize : isMobile ? 7.2 : 7.8;

  const productStartIdx = opts.columns.findIndex((c) => c.columnGroup === "product");
  const financeStartIdx = opts.columns.findIndex((c) => c.columnGroup === "finance");

  // Compute alternating shade band per product group prefix (e.g. Tuxum | Paket | Aprel | Avtomat | ...)
  const productGroupAltMap = new Map<number, boolean>();
  let currentGroupKey = "";
  let toggleAlt = false;
  opts.columns.forEach((c, idx) => {
    if (c.columnGroup !== "product") return;
    const prefix = productGroupPrefix(c.header);
    if (prefix !== currentGroupKey) {
      currentGroupKey = prefix;
      toggleAlt = !toggleAlt;
    }
    productGroupAltMap.set(idx, toggleAlt);
  });

  // Clean header strings for autoTable (product headers drawn vertically if rotateHeaders=true)
  const headRowText = opts.columns.map((c) => normalizePdfText(c.header));

  autoTable(doc, {
    startY: cursorY,
    theme: "grid",
    head: [headRowText],
    body: opts.rows.map((r) =>
      opts.columns.map((c) => {
        const v = r[c.key];
        if (v === null || v === undefined || v === "") return "";
        if (c.money) {
          return isLedger ? fmtLedgerMoney(Number(v)) : normalizePdfText(fmtMoney(Number(v)));
        }
        return normalizePdfText(v);
      })
    ),
    foot:
      opts.rows.length > 0
        ? [
            (() => {
              const firstNumericIdx = opts.columns.findIndex(
                (c) => (c.money || c.percent || c.number) && !c.noTotal
              );
              const labelIdx = opts.columns.findIndex(
                (c) => !(c.money || c.percent || c.number) && c.columnGroup !== "index" && !c.noTotal
              );
              return opts.columns.map((c, idx) => {
                if (c.footerText !== undefined) return normalizePdfText(c.footerText);
                const isNumeric = c.money || c.percent || c.number;
                if (idx === labelIdx && labelIdx !== -1 && labelIdx < firstNumericIdx) return "JAMI";
                if (!isNumeric || c.noTotal) return idx === 0 && labelIdx === -1 ? "JAMI" : "";
                const nums = opts.rows
                  .map((r) => Number(r[c.key]))
                  .filter((n) => Number.isFinite(n));
                if (nums.length === 0) return "";
                if (c.percent) {
                  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
                  return `${avg.toFixed(2)}%`;
                }
                const sum = nums.reduce((a, b) => a + b, 0);
                if (c.money) {
                  return isLedger ? fmtLedgerMoney(sum) : normalizePdfText(fmtMoney(sum));
                }
                if (sum === 0) return "";
                return normalizePdfText(
                  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(sum)
                );
              });
            })(),
          ]
        : undefined,
    styles: {
      font: "helvetica",
      fontSize: baseFontSize,
      cellPadding: { top: padV, right: padH, bottom: padV, left: padH },
      lineWidth: isLedger ? 0.18 : 0.18,
      lineColor: [110, 118, 129],
      textColor: [20, 24, 31],
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: 255,
      fontStyle: "bold",
      fontSize: headFontSize,
      lineWidth: 0.22,
      lineColor: [148, 163, 184],
      halign: "center",
      valign: "middle",
      ...(rotateHeaders ? { minCellHeight: 26 } : {}),
    },
    footStyles: {
      fillColor: [24, 30, 41],
      textColor: 255,
      fontStyle: "bold",
      fontSize: prodCount >= 28 ? 5.3 : baseFontSize,
      lineWidth: 0.22,
      lineColor: [71, 85, 105],
      cellPadding: { top: padV, right: padH * 0.7, bottom: padV, left: padH * 0.7 },
    },
    showFoot: "lastPage",
    alternateRowStyles: { fillColor: [246, 248, 252] },
    margin: { top: headerHeight, left: marginX, right: marginX, bottom: bottomMargin },
    tableWidth: isLedger ? usableWidth : "auto",
    horizontalPageBreak: false,
    showHead: "everyPage",
    rowPageBreak: "avoid",
    columnStyles:
      ledgerCfg?.colStyles ??
      opts.columns.reduce<Record<number, { halign: "left" | "right" | "center" }>>((acc, c, i) => {
        if (c.align) acc[i] = { halign: c.align };
        else if (c.money || c.percent || c.number) acc[i] = { halign: "right" };
        return acc;
      }, {}),
    didParseCell: (data) => {
      if (!isLedger) return;
      const col = opts.columns[data.column.index];
      if (!col) return;
      if (data.section === "head") {
        if (col.columnGroup === "product") {
          const alt = productGroupAltMap.get(data.column.index);
          data.cell.styles.fillColor = alt ? [47, 62, 82] : [60, 77, 100];
          if (rotateHeaders) {
            // Suppress horizontal wrapped glyphs; we draw crisp 90° vertical text in didDrawCell
            data.cell.text = [""];
          }
        } else if (col.columnGroup === "finance") {
          data.cell.styles.fillColor = [15, 23, 42];
        }
      } else if (data.section === "body") {
        if (col.columnGroup === "product") {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.textColor = [15, 23, 42];
          if (productGroupAltMap.get(data.column.index) && data.row.index % 2 === 0) {
            data.cell.styles.fillColor = [251, 252, 254];
          }
        } else if (col.key === "summa" || col.key === "hozirgi_qarz") {
          data.cell.styles.fontStyle = "bold";
        }
        if (col.columnGroup === "finance" && data.row.index % 2 === 1) {
          data.cell.styles.fillColor = [241, 245, 249];
        }
      }
    },
    didDrawCell: (data) => {
      if (!isLedger) return;
      const col = opts.columns[data.column.index];

      // Draw crisp 90° rotated vertical headers when product columns are dense (>= 16)
      if (rotateHeaders && data.section === "head" && col?.columnGroup === "product") {
        const label = normalizePdfText(col.header).replace(/\n/g, " ");
        const fSize = prodCount >= 28 ? 5.9 : 6.4;
        doc.setFont("helvetica", "bold").setFontSize(fSize).setTextColor(255, 255, 255);
        // Bottom-to-top rotation centered horizontally inside column
        const textX = data.cell.x + data.cell.width / 2 + fSize * 0.13;
        const textY = data.cell.y + data.cell.height - 1.5;
        doc.text(label, textX, textY, { angle: 90, maxWidth: data.cell.height - 2.5 });
      }

      // Draw subtle stronger vertical divider lines separating Mijoz | Mahsulotlar | Pul hisobi
      if (data.column.index === productStartIdx || data.column.index === financeStartIdx) {
        doc.setDrawColor(30, 41, 59);
        doc.setLineWidth(0.45);
        doc.line(data.cell.x, data.cell.y, data.cell.x, data.cell.y + data.cell.height);
      }
    },
    didDrawPage: () => {
      if (isLedger) {
        if (opts.ledgerHeaderDate || opts.ledgerWorkerName) {
          doc.setFont("helvetica", "bold").setFontSize(12.5).setTextColor(15, 23, 42);
          doc.text(normalizePdfText(opts.ledgerHeaderDate || opts.title), marginX, 7.2);
          if (opts.ledgerWorkerName) {
            doc.setFont("helvetica", "bold").setFontSize(11.5).setTextColor(15, 23, 42);
            doc.text(normalizePdfText(`Xodim: ${opts.ledgerWorkerName}`), pageWidth / 2, 7.2, { align: "center" });
          }
          doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(90, 100, 115);
          doc.text(normalizePdfText(opts.subtitle || "Dasturchi: MuzaffarZed"), pageWidth - marginX, 7.2, { align: "right" });
        } else {
          doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(15, 23, 42);
          doc.text(normalizePdfText(opts.title), marginX, 6.8);
          if (opts.subtitle) {
            doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(71, 85, 105);
            doc.text(normalizePdfText(opts.subtitle), pageWidth / 2, 6.8, { align: "center" });
          }
          doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(110, 118, 129);
          doc.text("Dasturchi: MuzaffarZed", pageWidth - marginX, 6.8, { align: "right" });
        }
        doc.setDrawColor(71, 85, 105).setLineWidth(0.32).line(marginX, 9.2, pageWidth - marginX, 9.2);
      } else {
        doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(20);
        doc.text(normalizePdfText(opts.title), pageWidth / 2, 11, { align: "center" });
        if (opts.subtitle) {
          doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(90);
          doc.text(normalizePdfText(opts.subtitle), pageWidth / 2, 17, { align: "center" });
        }
        doc.setDrawColor(210).line(marginX, headerHeight - 4, pageWidth - marginX, headerHeight - 4);
      }

      const pageCount = doc.getNumberOfPages();
      const current = doc.getCurrentPageInfo().pageNumber;
      doc.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(110);
      doc.text(generatedAt, marginX, pageHeight - 3.5);
      doc.text("Dasturchi: MuzaffarZed", pageWidth / 2, pageHeight - 3.5, { align: "center" });
      doc.text(`${current} / ${pageCount}`, pageWidth - marginX, pageHeight - 3.5, { align: "right" });
    },
  });

  // High-visibility bottom summary + cash & expense settlement panel on ledger layout
  if (isLedger && (opts.kpis?.length || opts.ledgerSettlement || opts.ledgerSettlementLines?.length)) {
    const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 0;
    const settlement = opts.ledgerSettlement;
    const hasKpis = Boolean(opts.kpis && opts.kpis.length > 0);
    const hasRefunds = Boolean(settlement && (settlement.cashRefundsTotal ?? 0) > 0);
    const kpiBarH = hasKpis ? 8.2 : 0;
    const settlementPanelH = settlement
      ? hasRefunds
        ? 29.0
        : 24.5
      : opts.ledgerSettlementLines?.length
        ? 11.5
        : 10.0;
    const totalNeededH = kpiBarH + (hasKpis ? 2.2 : 0) + settlementPanelH + 2.0;

    let cursorBottomY = finalY + 2.0;
    if (finalY <= 0 || cursorBottomY + totalNeededH > pageHeight - 6.5) {
      doc.addPage();
      const pageCount = doc.getNumberOfPages();
      doc.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(110);
      doc.text(generatedAt, marginX, pageHeight - 3.5);
      doc.text("Dasturchi: MuzaffarZed", pageWidth / 2, pageHeight - 3.5, { align: "center" });
      doc.text(`${pageCount} / ${pageCount}`, pageWidth - marginX, pageHeight - 3.5, { align: "right" });
      cursorBottomY = headerHeight + 2.5;
    }

    const boxW = usableWidth;
    if (hasKpis && opts.kpis) {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.25);
      doc.rect(marginX, cursorBottomY, boxW, kpiBarH, "FD");
      const summaryLine = opts.kpis
        .map((k) => `${normalizePdfText(k.label)}: ${normalizePdfText(k.value)}`)
        .join("   |   ");
      doc.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(15, 23, 42);
      doc.text(summaryLine, marginX + 3.0, cursorBottomY + 5.4, { maxWidth: boxW - 6 });
      cursorBottomY += kpiBarH + 2.2;
    }

    if (settlement) {
      const gap = 2.4;
      const readyCardW = Math.min(78, Math.max(62, boxW * 0.27));
      const leftZoneW = boxW - readyCardW - gap;
      const subGap = 2.0;
      const metricCardW = (leftZoneW - subGap * 2) / 3;
      const panelH = settlementPanelH;

      const formatExpLines = (items: PdfLedgerExpenseLine[] | undefined, maxW: number): string[] => {
        if (!items || items.length === 0) return ["Kiritilmagan"];
        const parts = items.slice(0, 6).map((e) => {
          const desc = normalizePdfText(e.note ? `${e.category} (${e.note})` : e.category);
          return `${desc}: ${fmtLedgerMoney(e.amount)}`;
        });
        if (items.length > 6) parts.push(`+${items.length - 6} ta`);
        const wrapped = doc.splitTextToSize(normalizePdfText(parts.join(" · ")), maxW) as string[];
        return wrapped.slice(0, 2);
      };

      // 1) Naqd tushum card
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.3);
      doc.roundedRect(marginX, cursorBottomY, metricCardW, panelH, 1.4, 1.4, "FD");
      doc.setFont("helvetica", "bold").setFontSize(8.2).setTextColor(71, 85, 105);
      doc.text("NAQD TUSHUM", marginX + 3.0, cursorBottomY + 5.0);
      doc.setFont("helvetica", "bold").setFontSize(12.5).setTextColor(15, 23, 42);
      doc.text(normalizePdfText(`${fmtLedgerMoney(settlement.naqdTotal)} so'm`), marginX + 3.0, cursorBottomY + 12.2, {
        maxWidth: metricCardW - 6,
      });
      if (hasRefunds) {
        doc.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(185, 28, 28);
        doc.text(
          normalizePdfText(`Naqd vozvrat: -${fmtLedgerMoney(settlement.cashRefundsTotal || 0)} so'm`),
          marginX + 3.0,
          cursorBottomY + 18.8,
          { maxWidth: metricCardW - 6 }
        );
      } else {
        doc.setFont("helvetica", "normal").setFontSize(7.8).setTextColor(100, 116, 139);
        doc.text("Kassaga kirgan naqd pul", marginX + 3.0, cursorBottomY + 18.5, { maxWidth: metricCardW - 6 });
      }

      // 2) Ishxona rasxodi card (amber/warm)
      const c2X = marginX + metricCardW + subGap;
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(217, 119, 6);
      doc.setLineWidth(0.42);
      doc.roundedRect(c2X, cursorBottomY, metricCardW, panelH, 1.4, 1.4, "FD");
      doc.setFont("helvetica", "bold").setFontSize(8.2).setTextColor(146, 64, 14);
      doc.text("ISHXONA RASXODI (BUDJET)", c2X + 3.0, cursorBottomY + 5.0, { maxWidth: metricCardW - 6 });
      doc.setFont("helvetica", "bold").setFontSize(12.8).setTextColor(180, 83, 9);
      doc.text(
        normalizePdfText(
          settlement.companyTotal > 0 ? `-${fmtLedgerMoney(settlement.companyTotal)} so'm` : "0 so'm"
        ),
        c2X + 3.0,
        cursorBottomY + 12.2,
        { maxWidth: metricCardW - 6 }
      );
      doc.setFont("helvetica", "bold").setFontSize(8.0).setTextColor(120, 53, 15);
      doc.text(formatExpLines(settlement.companyItems, metricCardW - 6), c2X + 3.0, cursorBottomY + 17.6);

      // 3) O'zim uchun (shaxsiy) card (sky)
      const c3X = c2X + metricCardW + subGap;
      doc.setFillColor(240, 249, 255);
      doc.setDrawColor(2, 132, 199);
      doc.setLineWidth(0.42);
      doc.roundedRect(c3X, cursorBottomY, metricCardW, panelH, 1.4, 1.4, "FD");
      doc.setFont("helvetica", "bold").setFontSize(8.2).setTextColor(7, 89, 133);
      doc.text("O'ZIM UCHUN (SHAXSIY)", c3X + 3.0, cursorBottomY + 5.0, { maxWidth: metricCardW - 6 });
      doc.setFont("helvetica", "bold").setFontSize(12.8).setTextColor(3, 105, 161);
      doc.text(
        normalizePdfText(
          settlement.personalTotal > 0 ? `-${fmtLedgerMoney(settlement.personalTotal)} so'm` : "0 so'm"
        ),
        c3X + 3.0,
        cursorBottomY + 12.2,
        { maxWidth: metricCardW - 6 }
      );
      doc.setFont("helvetica", "bold").setFontSize(8.0).setTextColor(12, 74, 110);
      doc.text(formatExpLines(settlement.personalItems, metricCardW - 6), c3X + 3.0, cursorBottomY + 17.6);

      // 4) TAYYOR TOPSHIRILADIGAN PUL highlight card
      const rX = marginX + leftZoneW + gap;
      doc.setFillColor(220, 252, 231);
      doc.setDrawColor(5, 150, 105);
      doc.setLineWidth(0.6);
      doc.roundedRect(rX, cursorBottomY, readyCardW, panelH, 1.6, 1.6, "FD");
      doc.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(6, 95, 70);
      doc.text("TAYYOR TOPSHIRILADIGAN PUL", rX + 3.2, cursorBottomY + 5.2, { maxWidth: readyCardW - 6.4 });
      doc.setFont("helvetica", "bold").setFontSize(15.2).setTextColor(6, 78, 59);
      doc.text(
        normalizePdfText(`${fmtLedgerMoney(settlement.netCashReady)} so'm`),
        rX + 3.2,
        cursorBottomY + 13.8,
        { maxWidth: readyCardW - 6.4 }
      );
      const totalOut =
        settlement.companyTotal + settlement.personalTotal + (settlement.cashRefundsTotal ?? 0);
      doc.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(21, 128, 61);
      doc.text(
        normalizePdfText(
          `${fmtLedgerMoney(settlement.naqdTotal)} - ${fmtLedgerMoney(totalOut)} = ${fmtLedgerMoney(settlement.netCashReady)}`
        ),
        rX + 3.2,
        cursorBottomY + 20.5,
        { maxWidth: readyCardW - 6.4 }
      );
    } else if (opts.ledgerSettlementLines && opts.ledgerSettlementLines.length > 0) {
      doc.setFillColor(240, 253, 244);
      doc.setDrawColor(16, 185, 129);
      doc.setLineWidth(0.35);
      doc.rect(marginX, cursorBottomY, boxW, 9.5, "FD");
      doc.setFont("helvetica", "bold").setFontSize(9.5).setTextColor(6, 78, 59);
      doc.text(
        normalizePdfText(opts.ledgerSettlementLines.join("   |   ")),
        marginX + 3.0,
        cursorBottomY + 6.2,
        { maxWidth: boxW - 6 }
      );
    } else {
      doc.setFont("helvetica", "normal").setFontSize(8.2).setTextColor(71, 85, 105);
      doc.text(
        "Kassa: ________________      O'zim: ________________      Umumiy: ________________      Imzo: ____________",
        marginX,
        cursorBottomY + 5.5
      );
    }
  }

  return doc;
}

export async function exportPdfReport(opts: PdfReportOptions) {
  const doc = await buildPdfDocument(opts);
  const blob = doc.output("blob");

  if (opts.dryRun) {
    return { doc, blob, pageCount: doc.getNumberOfPages() };
  }

  if (isAndroidNativeApp()) {
    const ok = await saveExportBlob(blob, opts.filename, "application/pdf");
    if (!ok) throw new Error("PDF faylini saqlab bo'lmadi");
    return { doc, blob, pageCount: doc.getNumberOfPages() };
  }

  doc.save(opts.filename);

  if (opts.openAfter === false) return { doc, blob, pageCount: doc.getNumberOfPages() };

  try {
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, "_blank");
    if (!win || win.closed || typeof win.closed === "undefined") {
      const a = document.createElement("a");
      a.href = blobUrl;
      a.target = "_blank";
      a.rel = "noopener";
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    // Silent — file is already saved
  }
  return { doc, blob, pageCount: doc.getNumberOfPages() };
}

export async function generatePdfReport(opts: PdfReportOptions) {
  const doc = await buildPdfDocument(opts);
  const blob = doc.output("blob");

  if (opts.dryRun) {
    return { doc, blob, pageCount: doc.getNumberOfPages() };
  }

  if (isAndroidNativeApp()) {
    const ok = await saveExportBlob(blob, opts.filename, "application/pdf");
    if (!ok) throw new Error("PDF faylni telefon xotirasiga saqlab bo'lmadi");
    return { doc, blob, pageCount: doc.getNumberOfPages() };
  }

  doc.save(opts.filename);

  if (opts.openAfter === false) return { doc, blob, pageCount: doc.getNumberOfPages() };

  try {
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, "_blank");
    if (!win || win.closed || typeof win.closed === "undefined") {
      const a = document.createElement("a");
      a.href = blobUrl;
      a.target = "_blank";
      a.rel = "noopener";
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    // Silent — file is already saved
  }
  return { doc, blob, pageCount: doc.getNumberOfPages() };
}
