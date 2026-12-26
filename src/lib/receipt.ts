import { fmtMoney, fmtDate } from "./format";
import {
  getSavedThermalPrinter,
  isAndroidNativeApp,
  printHtmlDocument,
  printThermalEscPos,
  sanitizeSmsGsm7,
} from "./native-bridge";
import { cyrillicToLatinDisplay } from "./search-utils";

function escPosClean(text: string): string {
  return sanitizeSmsGsm7(cyrillicToLatinDisplay(text));
}

function escPosRow(left: string, right: string, width: number): string {
  const l = escPosClean(left);
  const r = escPosClean(right);
  if (l.length + r.length + 1 <= width) {
    return l + " ".repeat(width - l.length - r.length) + r;
  }
  const maxL = Math.max(4, width - r.length - 1);
  return l.slice(0, maxL) + " " + r;
}

function escPosCenter(text: string, width: number): string {
  const clean = escPosClean(text).slice(0, width);
  const pad = Math.max(0, Math.floor((width - clean.length) / 2));
  return " ".repeat(pad) + clean;
}

export function buildEscPosSaleReceipt(data: ReceiptData, widthCols = 32): string {
  const hr = "-".repeat(widthCols);
  const lines: string[] = [
    escPosCenter(data.shop.toUpperCase(), widthCols),
    ...(data.branch ? [escPosCenter(data.branch, widthCols)] : []),
    escPosCenter(fmtDate(data.date), widthCols),
    ...(data.receiptNo ? [escPosCenter(`Chek #${data.receiptNo}`, widthCols)] : []),
    ...(data.cashier ? [`Sotuvchi: ${escPosClean(data.cashier)}`] : []),
    ...(data.customer ? [`Mijoz: ${escPosClean(data.customer)}`] : []),
    hr,
  ];
  for (const i of data.items) {
    lines.push(escPosClean(i.name).slice(0, widthCols));
    lines.push(
      escPosRow(
        ` ${i.qty}${i.unit ? ` ${i.unit}` : ""} x ${fmtMoney(i.price)}`,
        fmtMoney(i.qty * i.price),
        widthCols
      )
    );
  }
  lines.push(hr);
  if (data.discount && data.discount > 0) {
    lines.push(escPosRow("Oraliq:", fmtMoney(data.subtotal ?? data.total + data.discount), widthCols));
    lines.push(escPosRow("Chegirma:", `-${fmtMoney(data.discount)}`, widthCols));
  }
  lines.push(escPosRow("JAMI:", fmtMoney(data.total), widthCols));
  lines.push(escPosRow(`To'landi (${data.method}):`, fmtMoney(data.paid), widthCols));
  if (data.debt > 0) {
    lines.push(escPosRow("QARZ:", fmtMoney(data.debt), widthCols));
  }
  lines.push(hr);
  lines.push(escPosCenter("Xaridingiz uchun rahmat!", widthCols));
  lines.push(escPosCenter("Dasturchi: MuzaffarZed", widthCols));
  return lines.join("\n") + "\n";
}

export function buildEscPosDebtReceipt(data: DebtPaymentReceiptData, widthCols = 32): string {
  const hr = "-".repeat(widthCols);
  const lines: string[] = [
    escPosCenter(data.shop.toUpperCase(), widthCols),
    escPosCenter("QARZ TO'LOVI KVITANSIYASI", widthCols),
    ...(data.branch ? [escPosCenter(data.branch, widthCols)] : []),
    escPosCenter(fmtDate(data.date), widthCols),
    ...(data.receiptNo ? [escPosCenter(`Chek #${data.receiptNo}`, widthCols)] : []),
    ...(data.cashier ? [`Kassir: ${escPosClean(data.cashier)}`] : []),
    `Mijoz: ${escPosClean(data.customer)}`,
    hr,
    escPosRow(`To'landi (${data.method}):`, fmtMoney(data.amount), widthCols),
    escPosRow("Qoplangan:", fmtMoney(data.debtCleared), widthCols),
    escPosRow("QOLGAN QARZ:", fmtMoney(data.remainingDebt), widthCols),
    ...(data.note ? [`Izoh: ${escPosClean(data.note)}`] : []),
    hr,
    escPosCenter("Rahmat! · MuzaffarZed", widthCols),
  ];
  return lines.join("\n") + "\n";
}

export interface ReceiptData {
  shop: string;
  branch?: string;
  date: Date;
  cashier?: string;
  customer?: string;
  items: Array<{ name: string; qty: number; price: number; unit?: string }>;
  subtotal?: number;
  discount?: number;
  total: number;
  paid: number;
  debt: number;
  method: string;
  receiptNo?: string;
}

export function printReceipt(data: ReceiptData, opts?: { forceSystemDialog?: boolean }) {
  if (!opts?.forceSystemDialog && isAndroidNativeApp()) {
    const btPrinter = getSavedThermalPrinter();
    if (btPrinter?.address) {
      const escPosText = buildEscPosSaleReceipt(data, btPrinter.width || 32);
      const res = printThermalEscPos(escPosText, btPrinter.address);
      if (res.ok) return;
    }
  }
  const rows = data.items
    .map(
      (i) => `
    <tr>
      <td colspan="3" style="padding-top:4px">${escapeHtml(i.name)}</td>
    </tr>
    <tr>
      <td>${i.qty}${i.unit ? ` ${escapeHtml(i.unit)}` : ""} × ${fmtMoney(i.price)}</td>
      <td></td>
      <td style="text-align:right">${fmtMoney(i.qty * i.price)}</td>
    </tr>`
    )
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Chek</title>
    <style>
      @page { size: 80mm auto; margin: 4mm; }
      body { font-family: 'Courier New', monospace; font-size: 12px; width: 72mm; margin: 0; color: #000; background: #fff; }
      h2 { text-align:center; margin: 4px 0; font-size: 14px; }
      .meta, .foot { text-align:center; font-size: 11px; }
      hr { border: none; border-top: 1px dashed #000; margin: 6px 0; }
      table { width: 100%; border-collapse: collapse; }
      .totals td { padding-top: 2px; }
      .totals .lbl { color: #000; }
      .totals .val { text-align: right; font-weight: bold; }
    </style></head><body>
    <h2>${escapeHtml(data.shop)}</h2>
    ${data.branch ? `<div class="meta">${escapeHtml(data.branch)}</div>` : ""}
    <div class="meta">${fmtDate(data.date)}</div>
    ${data.receiptNo ? `<div class="meta">№ ${escapeHtml(data.receiptNo)}</div>` : ""}
    ${data.cashier ? `<div class="meta">Sotuvchi: ${escapeHtml(data.cashier)}</div>` : ""}
    ${data.customer ? `<div class="meta">Mijoz: ${escapeHtml(data.customer)}</div>` : ""}
    <hr/>
    <table>${rows}</table>
    <hr/>
    <table class="totals">
      ${
        data.discount && data.discount > 0
          ? `
        <tr><td class="lbl">Oraliq summa</td><td class="val">${fmtMoney(data.subtotal ?? data.total + data.discount)}</td></tr>
        <tr><td class="lbl">Chegirma</td><td class="val">-${fmtMoney(data.discount)}</td></tr>
      `
          : ""
      }
      <tr><td class="lbl">JAMI</td><td class="val">${fmtMoney(data.total)}</td></tr>
      <tr><td class="lbl">To'landi (${escapeHtml(data.method)})</td><td class="val">${fmtMoney(data.paid)}</td></tr>
      ${data.debt > 0 ? `<tr><td class="lbl">QARZ</td><td class="val">${fmtMoney(data.debt)}</td></tr>` : ""}
    </table>
    <hr/>
    <div class="foot">Xaridingiz uchun rahmat!<br/>Dasturchi: MuzaffarZed</div>
    <script>window.onload=()=>{try{window.print();}catch(_){}}</script>
  </body></html>`;
  printHtmlDocument(html, `SavdoPro Chek ${data.receiptNo ?? ""}`.trim());
}

export interface DebtPaymentReceiptData {
  shop: string;
  branch?: string;
  date: Date;
  cashier?: string;
  customer: string;
  amount: number;
  debtCleared: number;
  remainingDebt: number;
  method: string;
  receiptNo?: string;
  note?: string;
}

export function printDebtPaymentReceipt(data: DebtPaymentReceiptData, opts?: { forceSystemDialog?: boolean }) {
  if (!opts?.forceSystemDialog && isAndroidNativeApp()) {
    const btPrinter = getSavedThermalPrinter();
    if (btPrinter?.address) {
      const escPosText = buildEscPosDebtReceipt(data, btPrinter.width || 32);
      const res = printThermalEscPos(escPosText, btPrinter.address);
      if (res.ok) return;
    }
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Qarz to'lovi cheki</title>
    <style>
      @page { size: 80mm auto; margin: 4mm; }
      body { font-family: 'Courier New', monospace; font-size: 12px; width: 72mm; margin: 0; color: #000; background: #fff; }
      h2 { text-align:center; margin: 4px 0; font-size: 14px; }
      .meta, .foot { text-align:center; font-size: 11px; }
      hr { border: none; border-top: 1px dashed #000; margin: 6px 0; }
      table { width: 100%; border-collapse: collapse; }
      .totals td { padding-top: 3px; }
      .totals .lbl { color: #000; }
      .totals .val { text-align: right; font-weight: bold; }
    </style></head><body>
    <h2>${escapeHtml(data.shop)}</h2>
    <div class="meta">QARZ TO'LOVI KVITANSIYASI</div>
    ${data.branch ? `<div class="meta">${escapeHtml(data.branch)}</div>` : ""}
    <div class="meta">${fmtDate(data.date)}</div>
    ${data.receiptNo ? `<div class="meta">№ ${escapeHtml(data.receiptNo)}</div>` : ""}
    ${data.cashier ? `<div class="meta">Kassir: ${escapeHtml(data.cashier)}</div>` : ""}
    <div class="meta">Mijoz: <strong>${escapeHtml(data.customer)}</strong></div>
    <hr/>
    <table class="totals">
      <tr><td class="lbl">To'langan summa (${escapeHtml(data.method)}):</td><td class="val">${fmtMoney(data.amount)}</td></tr>
      <tr><td class="lbl">Qoplangan qarz:</td><td class="val">${fmtMoney(data.debtCleared)}</td></tr>
      <tr><td class="lbl">QOLGAN QARZ:</td><td class="val">${fmtMoney(data.remainingDebt)}</td></tr>
      ${data.note ? `<tr><td colspan="2" style="font-size:10px;padding-top:4px">Izoh: ${escapeHtml(data.note)}</td></tr>` : ""}
    </table>
    <hr/>
    <div class="foot">To'lovingiz uchun rahmat!<br/>Dasturchi: MuzaffarZed</div>
    <script>window.onload=()=>{try{window.print();}catch(_){}}</script>
  </body></html>`;
  printHtmlDocument(html, `Qarz Cheki - ${data.customer}`);
}

export interface AktSverkaItem {
  date: string;
  type: "sale" | "payment";
  title: string;
  docNo?: string;
  debit: number;
  credit: number;
  balance: number;
}

export function printAktSverka(customerName: string, items: AktSverkaItem[], finalBalance: number, dateStr: string) {
  const rows = items
    .map(
      (it) => `
    <tr>
      <td style="padding:4px;border-bottom:1px solid #ddd;font-size:11px">${escapeHtml(it.date)}</td>
      <td style="padding:4px;border-bottom:1px solid #ddd;font-size:11px">${escapeHtml(it.title)}</td>
      <td style="padding:4px;border-bottom:1px solid #ddd;font-size:11px;text-align:right">${it.debit > 0 ? fmtMoney(it.debit) : "—"}</td>
      <td style="padding:4px;border-bottom:1px solid #ddd;font-size:11px;text-align:right">${it.credit > 0 ? fmtMoney(it.credit) : "—"}</td>
      <td style="padding:4px;border-bottom:1px solid #ddd;font-size:11px;text-align:right;font-weight:bold">${fmtMoney(it.balance)}</td>
    </tr>`
    )
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Akt Sverka — ${escapeHtml(customerName)}</title>
    <style>
      @page { size: auto; margin: 10mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 12px; color: #111; background: #fff; margin: 0; padding: 12px; }
      h2 { margin: 0 0 4px 0; font-size: 18px; }
      .meta { font-size: 12px; color: #555; margin-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; }
      th { background: #f3f4f6; text-align: left; padding: 6px 4px; font-size: 11px; border-bottom: 2px solid #ccc; }
      .total-box { margin-top: 16px; padding: 10px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; text-align: right; }
      .total-box strong { font-size: 14px; }
    </style></head><body>
    <h2>SavdoPro — O'zaro hisob-kitob solishtirma dalolatnomasi (Akt Sverka)</h2>
    <div class="meta">Mijoz: <strong>${escapeHtml(customerName)}</strong> | Holati: ${escapeHtml(dateStr)}</div>
    <table>
      <thead>
        <tr>
          <th>Sana</th>
          <th>Operatsiya turi</th>
          <th style="text-align:right">Kirim (Qarz +)</th>
          <th style="text-align:right">Chiqim (To'lov -)</th>
          <th style="text-align:right">Qoldiq qarz</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="total-box">
      Hozirgi qarz qoldig'i: <strong>${fmtMoney(finalBalance)}</strong>
    </div>
    <div style="margin-top:24px;font-size:11px;color:#777;text-align:center">
      SavdoPro mustaqil savdo tizimi · Dasturchi: MuzaffarZed
    </div>
    <script>window.onload=()=>{try{window.print();}catch(_){}}</script>
  </body></html>`;
  printHtmlDocument(html, `Akt Sverka - ${customerName}`);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
