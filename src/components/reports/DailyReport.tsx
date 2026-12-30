import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Calculator, Download, FileText, Filter, Loader2, Printer } from "lucide-react";
import { CashCounterDialog } from "@/components/cash/CashCounterDialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dayBoundsMs, roundQty } from "@/lib/accounting";
import { useAuth } from "@/lib/auth-context";
import { downloadCSV } from "@/lib/csv";
import { fmtMoney, getProductUnit, localDateISO } from "@/lib/format";
import { useBusinessDayRollover } from "@/lib/use-business-day";
import {
  compareProductsOrder,
  getSyncNetworkConfig,
  listLocalBranches,
  listLocalCustomers,
  listLocalExpenses,
  listLocalPayments,
  listLocalProducts,
  listLocalReturns,
  listLocalSales,
} from "@/lib/local-db";
import { exportPdfReport, type PdfReportColumn } from "@/lib/pdf-report";
import { printHtmlDocument } from "@/lib/native-bridge";
import { UnassignedSalesRepair } from "@/components/sales/UnassignedSalesRepair";
import { cn } from "@/lib/utils";

interface DailyReportProps {
  embedded?: boolean;
}

type ColumnScope = "sold" | "chart" | "pinned" | "all_chart_and_sold";

export function DailyReport({ embedded = false }: DailyReportProps) {
  const { isSuperAdmin, profile } = useAuth();

  const [date, setDate] = useState(() => localDateISO());
  const currentBusinessDay = useBusinessDayRollover(date, setDate);
  const [branchId, setBranchId] = useState<string>("all");
  const [colScope, setColScope] = useState<ColumnScope>("sold");
  const [counterOpen, setCounterOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"pdf" | "csv" | "print" | null>(null);
  const exportNowRef = useRef<(format: "pdf" | "csv" | "print") => Promise<void>>(async () => {});

  const [fromMs, toMs] = useMemo(() => dayBoundsMs(date), [date]);

  const { data: branches = [] } = useQuery({
    queryKey: ["branches"],
    queryFn: listLocalBranches,
  });

  const { data: products = [] } = useQuery({
    queryKey: ["products"],
    queryFn: listLocalProducts,
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const { data: sales = [] } = useQuery({
    queryKey: ["daily-report-sales", date, branchId],
    queryFn: () => listLocalSales({ fromTs: fromMs, toTs: toMs, branchId }),
  });

  const { data: allPayments = [] } = useQuery({
    queryKey: ["daily-report-payments", date, branchId],
    queryFn: async () => {
      const list = await listLocalPayments({ fromTs: fromMs, toTs: toMs });
      if (branchId === "all") return list;
      return list.filter(
        (p) => p.sales?.branch_id === branchId || p.customers?.branch_id === branchId || p.branch_id === branchId
      );
    },
  });

  const { data: syncCfg } = useQuery({
    queryKey: ["sync-config"],
    queryFn: getSyncNetworkConfig,
  });

  const { data: expenses = [] } = useQuery({
    queryKey: ["daily-report-expenses", date, branchId],
    queryFn: () => listLocalExpenses({ fromTs: fromMs, toTs: toMs, branchId }),
  });

  const { data: returns = [] } = useQuery({
    queryKey: ["daily-report-returns", date, branchId],
    queryFn: () => listLocalReturns({ fromTs: fromMs, toTs: toMs, branchId }),
  });

  const workerDisplayName = useMemo(() => {
    const names = Array.from(
      new Set(
        sales
          .map((s) => s.cashier_name?.trim())
          .filter((n): n is string => Boolean(n))
      )
    );
    if (names.length === 1) return names[0];
    if (names.length > 1) return names.join(", ");
    return syncCfg?.workerName?.trim() || profile?.name?.trim() || "Muzaffar";
  }, [sales, syncCfg?.workerName, profile?.name]);

  const cashSettlement = useMemo(() => {
    const companyItems = expenses.filter((e) => e.scope === "company");
    const personalItems = expenses.filter((e) => e.scope === "personal");
    const companyExp = companyItems.reduce((s, e) => s + Number(e.amount || 0), 0);
    const personalExp = personalItems.reduce((s, e) => s + Number(e.amount || 0), 0);
    const cashRefunds = returns
      .filter((r) => r.refund_method === "cash_refund")
      .reduce((s, r) => s + Number(r.total_return || 0), 0);
    const debtReturns = returns
      .filter((r) => r.refund_method === "debt_reduce")
      .reduce((s, r) => s + Number(r.total_return || 0), 0);
    return {
      companyItems,
      personalItems,
      companyExp,
      personalExp,
      cashRefunds,
      debtReturns,
    };
  }, [expenses, returns]);

  const customerMap = useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers]
  );

  // Build product column list strictly obeying the user's fixed custom product sequence (`compareProductsOrder`)!
  const productOrder = useMemo(() => {
    const orderedCatalog = [...products].sort(compareProductsOrder);
    const metaByName = new Map<
      string,
      { unit?: string | null; in_chart: boolean; pinned: boolean; sort_order?: number; created_at?: string }
    >();
    const soldQtyByName = new Map<string, number>();

    for (const p of orderedCatalog) {
      metaByName.set(p.name, {
        unit: p.unit,
        in_chart: p.in_chart ?? true,
        pinned: !!p.pinned,
        sort_order: p.sort_order,
        created_at: p.created_at,
      });
    }
    for (const s of sales) {
      for (const it of s.items ?? []) {
        soldQtyByName.set(it.product_name, roundQty((soldQtyByName.get(it.product_name) ?? 0) + Number(it.quantity || 0)));
        if (!metaByName.has(it.product_name)) {
          metaByName.set(it.product_name, { unit: it.unit, in_chart: true, pinned: false });
        }
      }
    }

    const candidates: Array<{
      name: string;
      unit: string;
      pinned?: boolean;
      sort_order?: number;
      created_at?: string;
    }> = [];
    const seen = new Set<string>();
    const pushItem = (
      name: string,
      meta?: { unit?: string | null; pinned?: boolean; sort_order?: number; created_at?: string }
    ) => {
      if (seen.has(name)) return;
      seen.add(name);
      candidates.push({
        name,
        unit: getProductUnit(name, null, meta?.unit),
        pinned: meta?.pinned,
        sort_order: meta?.sort_order,
        created_at: meta?.created_at,
      });
    };

    if (colScope === "sold") {
      for (const p of orderedCatalog) {
        if ((soldQtyByName.get(p.name) ?? 0) > 0) pushItem(p.name, p);
      }
      for (const name of soldQtyByName.keys()) {
        if (!seen.has(name)) pushItem(name, metaByName.get(name));
      }
    } else if (colScope === "pinned") {
      for (const p of orderedCatalog) {
        if (p.pinned) pushItem(p.name, p);
      }
      for (const name of soldQtyByName.keys()) {
        if (metaByName.get(name)?.pinned) pushItem(name, metaByName.get(name));
      }
    } else if (colScope === "chart") {
      for (const p of orderedCatalog) {
        if (p.in_chart ?? true) pushItem(p.name, p);
      }
    } else {
      for (const p of orderedCatalog) {
        if (p.pinned || p.in_chart || (soldQtyByName.get(p.name) ?? 0) > 0) {
          pushItem(p.name, p);
        }
      }
      for (const name of soldQtyByName.keys()) {
        if (!seen.has(name)) pushItem(name, metaByName.get(name));
      }
    }

    return candidates.sort(compareProductsOrder).map(({ name, unit }) => ({ name, unit }));
  }, [products, sales, colScope]);

  const formatUnitMapText = (
    unitMap: Record<string, number> | undefined,
    defaultUnit: string,
    compact = false
  ): string => {
    if (!unitMap) return "";
    const entries = Object.entries(unitMap).filter(([, qty]) => qty > 0);
    if (entries.length === 0) return "";
    if (entries.length === 1) {
      const [u, q] = entries[0];
      const qStr = String(roundQty(q));
      if (u === defaultUnit) return qStr;
      return compact ? `${qStr}${u === "kg" ? "kg" : u}` : `${qStr} ${u}`;
    }
    const ordered = [...entries].sort(([a], [b]) => (a === defaultUnit ? -1 : b === defaultUnit ? 1 : a.localeCompare(b)));
    return ordered
      .map(([u, q]) => {
        const qStr = String(roundQty(q));
        if (u === defaultUnit && compact) return qStr;
        return compact ? `${qStr}${u}` : `${qStr} ${u}`;
      })
      .join(compact ? "/" : " + ");
  };

  type Row = {
    customerId: string;
    customerName: string;
    productQty: Map<string, number>;
    productUnits: Map<string, Record<string, number>>;
    summa: number;
    naqd: number;
    click: number;
    qarz: number;
    eskiQarzTolovi: number;
    debtReturns: number;
    customerBalance: number;
    firstSaleAt: number;
  };

  const rows = useMemo<Row[]>(() => {
    const byCust = new Map<string, Row>();
    const getOrInit = (id: string, fallbackName?: string | null) => {
      let r = byCust.get(id);
      if (!r) {
        const isUnassigned = id.startsWith("unassigned");
        const cust = !isUnassigned ? customerMap.get(id) : undefined;
        r = {
          customerId: id,
          customerName: cust?.name ?? fallbackName ?? (isUnassigned ? "Mijozsiz sotuv" : "Mijoz"),
          productQty: new Map(),
          productUnits: new Map(),
          summa: 0,
          naqd: 0,
          click: 0,
          qarz: 0,
          eskiQarzTolovi: 0,
          debtReturns: 0,
          customerBalance: cust?.balance ?? 0,
          firstSaleAt: Number.POSITIVE_INFINITY,
        };
        byCust.set(id, r);
      }
      return r;
    };

    const saleKeyBySaleId = new Map<string, string>();
    let unassignedSeq = 0;

    for (const s of sales) {
      let cid = s.customer_id ?? "";
      let fallbackName = s.customers?.name ?? s.customer_name;
      if (!cid) {
        unassignedSeq += 1;
        cid = `unassigned:${s.id}`;
        const t = new Date(s.created_at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" });
        fallbackName = `⚠️ Mijozsiz #${unassignedSeq} (${t})`;
      }
      saleKeyBySaleId.set(s.id, cid);
      const r = getOrInit(cid, fallbackName);
      r.summa += Number(s.total_sale || 0);
      const ts = new Date(s.created_at).getTime();
      if (ts < r.firstSaleAt) r.firstSaleAt = ts;

      for (const it of s.items ?? []) {
        const q = Number(it.quantity || 0);
        const prevQty = r.productQty.get(it.product_name) ?? 0;
        r.productQty.set(it.product_name, roundQty(prevQty + q));
        const unitName = getProductUnit(it.product_name, null, it.unit);
        const curMap = r.productUnits.get(it.product_name) ?? {};
        curMap[unitName] = roundQty((curMap[unitName] ?? 0) + q);
        r.productUnits.set(it.product_name, curMap);
      }
    }

    for (const p of allPayments) {
      const cid =
        p.customer_id ??
        p.sales?.customer_id ??
        (p.sale_id ? saleKeyBySaleId.get(p.sale_id) : undefined) ??
        `unassigned-pay:${p.id}`;
      const r = getOrInit(cid, p.customers?.name ?? p.customer_name);
      const amt = Number(p.amount || 0);
      if (p.method === "cash") r.naqd += amt;
      else if (p.method === "click") r.click += amt;
    }

    for (const ret of returns) {
      if (ret.refund_method === "debt_reduce" && ret.customer_id) {
        const r = getOrInit(ret.customer_id, ret.customer_name);
        r.debtReturns += Number(ret.total_return || 0);
      }
    }

    return Array.from(byCust.values())
      .map((r) => {
        const paidToday = r.naqd + r.click;
        r.qarz = Math.max(0, r.summa - paidToday);
        r.eskiQarzTolovi = Math.max(0, paidToday - r.summa);
        return r;
      })
      .sort((a, b) =>
        a.firstSaleAt === b.firstSaleAt
          ? a.customerName.localeCompare(b.customerName)
          : a.firstSaleAt - b.firstSaleAt
      );
  }, [sales, allPayments, returns, customerMap]);

  const totals = useMemo(() => {
    const t = {
      summa: 0,
      naqd: 0,
      click: 0,
      qarz: 0,
      eskiQarzTolovi: 0,
      debtReturns: 0,
      customerBalance: 0,
      productQty: new Map<string, number>(),
      productUnits: new Map<string, Record<string, number>>(),
    };
    for (const r of rows) {
      t.summa += r.summa;
      t.naqd += r.naqd;
      t.click += r.click;
      t.qarz += r.qarz;
      t.eskiQarzTolovi += r.eskiQarzTolovi;
      t.debtReturns += r.debtReturns;
      t.customerBalance += r.customerBalance;
      r.productQty.forEach((qty, name) => {
        t.productQty.set(name, roundQty((t.productQty.get(name) ?? 0) + qty));
      });
      r.productUnits.forEach((uMap, name) => {
        const agg = t.productUnits.get(name) ?? {};
        for (const [u, q] of Object.entries(uMap)) {
          agg[u] = roundQty((agg[u] ?? 0) + q);
        }
        t.productUnits.set(name, agg);
      });
    }
    return { ...t, eskiQarz: t.customerBalance - t.qarz + t.eskiQarzTolovi + t.debtReturns };
  }, [rows]);

  const branchLabel =
    branchId === "all"
      ? "Barcha filiallar"
      : branches.find((b) => b.id === branchId)?.name ?? "—";

  const buildColumns = (): PdfReportColumn[] => {
    const cols: PdfReportColumn[] = [
      { header: "#", key: "n", align: "center", columnGroup: "index", noTotal: true },
      { header: "Mijoz", key: "mijoz", align: "left", columnGroup: "customer" },
    ];
    productOrder.forEach((p) => {
      const lower = p.name.toLowerCase();
      const unitAlreadyInName =
        lower.includes(p.unit.toLowerCase()) || p.unit === "dona";
      const totalUnitTxt = formatUnitMapText(totals.productUnits.get(p.name), p.unit, true);
      cols.push({
        header: unitAlreadyInName ? p.name : `${p.name}\n(${p.unit})`,
        key: `p_${p.name}`,
        align: "center",
        number: true,
        footerText: totalUnitTxt,
        columnGroup: "product",
      });
    });
    cols.push({ header: "SUMMA", key: "summa", money: true, columnGroup: "finance" });
    cols.push({ header: "NAQD", key: "naqd", money: true, columnGroup: "finance" });
    cols.push({ header: "CLICK", key: "click", money: true, columnGroup: "finance" });
    cols.push({ header: "QARZ", key: "qarz", money: true, columnGroup: "finance" });
    cols.push({ header: "ESKI QARZ", key: "eski_qarz", money: true, columnGroup: "finance" });
    cols.push({ header: "ESKI TO'LOV", key: "eski_qarz_tolovi", money: true, columnGroup: "finance" });
    cols.push({ header: "HOZIRGI QARZ", key: "hozirgi_qarz", money: true, columnGroup: "finance" });
    return cols;
  };

  const buildExportRows = (includeTotalRow = false) => {
    const data: Array<Record<string, unknown>> = rows.map((r, i) => {
      const base: Record<string, unknown> = { n: i + 1, mijoz: r.customerName };
      productOrder.forEach((p) => {
        const txt = formatUnitMapText(r.productUnits.get(p.name), p.unit, true);
        base[`p_${p.name}`] = txt || "";
      });
      base.summa = r.summa;
      base.naqd = r.naqd;
      base.click = r.click;
      base.qarz = r.qarz;
      base.eski_qarz = r.customerBalance - r.qarz + r.eskiQarzTolovi + r.debtReturns;
      base.eski_qarz_tolovi = r.eskiQarzTolovi;
      base.hozirgi_qarz = r.customerBalance;
      return base;
    });
    if (includeTotalRow) {
      const totalRow: Record<string, unknown> = { n: "", mijoz: "JAMI" };
      productOrder.forEach((p) => {
        totalRow[`p_${p.name}`] = formatUnitMapText(totals.productUnits.get(p.name), p.unit, true) || "";
      });
      totalRow.summa = totals.summa;
      totalRow.naqd = totals.naqd;
      totalRow.click = totals.click;
      totalRow.qarz = totals.qarz;
      totalRow.eski_qarz = totals.eskiQarz;
      totalRow.eski_qarz_tolovi = totals.eskiQarzTolovi;
      totalRow.hozirgi_qarz = totals.customerBalance;
      data.push(totalRow);
    }
    return data;
  };

  const escapeHtml = (val: string) =>
    val.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const exportNow = async (format: "pdf" | "csv" | "print") => {
    setExportingFormat(format);
    try {
      if (!rows.length) {
        toast.warning("Bu kunda ma'lumot yo'q");
        return;
      }
      const cols = buildColumns();
      const file = `kunlik-${date}`;
      if (format === "csv") {
        await downloadCSV(`${file}.csv`, buildExportRows(true));
        toast.success("CSV saqlandi");
      } else if (format === "print") {
        const exportRows = buildExportRows(false);
        const fmtPlain = (n: number) =>
          new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(n || 0));
        const isDense = productOrder.length >= 16;
        const headCells = cols
          .map((c) => {
            const label = escapeHtml(c.header).replace(/\n/g, isDense && c.columnGroup === "product" ? " " : "<br/>");
            const inner =
              isDense && c.columnGroup === "product"
                ? `<div class="vtxt">${label}</div>`
                : label;
            return `<th class="${c.columnGroup ?? ""}">${inner}</th>`;
          })
          .join("");
        const bodyRows = exportRows
          .map((r) => {
            const tds = cols
              .map((c) => {
                const v = r[c.key];
                let txt = "";
                if (v !== null && v !== undefined && v !== "") {
                  txt = c.money ? fmtPlain(Number(v)) : String(v);
                }
                const cls = [c.columnGroup ?? "", c.align ?? (c.money || c.number ? "right" : "left")].join(" ");
                return `<td class="${cls}">${escapeHtml(txt)}</td>`;
              })
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        const footCells = cols
          .map((c, idx) => {
            if (idx === 1) return `<td class="left">JAMI</td>`;
            if (c.footerText !== undefined) return `<td class="right">${escapeHtml(c.footerText)}</td>`;
            if (!(c.money || c.number) || c.noTotal) return `<td></td>`;
            const sum = exportRows.reduce((acc, r) => acc + (Number(r[c.key]) || 0), 0);
            const valStr = c.money ? fmtPlain(sum) : sum ? String(roundQty(sum)) : "";
            return `<td class="right">${escapeHtml(valStr)}</td>`;
          })
          .join("");
        const netCashReady =
          totals.naqd -
          cashSettlement.companyExp -
          cashSettlement.personalExp -
          cashSettlement.cashRefunds;
        const formatExpBreak = (items: typeof cashSettlement.companyItems) =>
          items
            .slice(0, 6)
            .map((e) => `${e.note ? `${e.category} (${e.note})` : e.category}: ${fmtPlain(e.amount)}`)
            .join(" · ");
        const companyExpBreakdown = formatExpBreak(cashSettlement.companyItems);
        const personalExpBreakdown = formatExpBreak(cashSettlement.personalItems);
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>Kunlik hisobot ${escapeHtml(date)}</title><style>
@page{size:A4 landscape;margin:4mm;}
body{font-family:Arial,sans-serif;font-size:${productOrder.length >= 22 ? "8px" : "9.5px"};color:#0f172a;margin:0;}
.hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2.5px solid #0f172a;padding:4px 0 6px;margin-bottom:5px;gap:12px;}
.hdr-date{font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#0f172a;}
.hdr-worker{font-size:18px;font-weight:800;color:#065f46;background:#ecfdf5;border:1.5px solid #10b981;border-radius:6px;padding:2px 10px;}
.hdr-meta{font-size:9.5px;color:#475569;text-align:right;font-weight:600;}
table{width:100%;border-collapse:collapse;table-layout:fixed;}
th,td{border:1px solid #64748b;padding:${productOrder.length >= 22 ? "1.5px 2px" : "2.2px 3.5px"};line-height:1.15;overflow:hidden;}
thead th{background:#1e293b;color:#fff;font-size:${productOrder.length >= 22 ? "7.5px" : "8.5px"};text-align:center;}
thead th.product{background:#334155;${productOrder.length >= 16 ? "height:82px;vertical-align:bottom;padding:3px 1px;" : ""}}
thead th .vtxt{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;margin:0 auto;font-size:7.5px;}
tbody tr:nth-child(even){background:#f8fafc;}
tbody td.product{text-align:center;font-weight:700;}
tbody td.right{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
tbody td.center{text-align:center;}
tbody td.customer{white-space:nowrap;text-overflow:ellipsis;}
tbody td.finance:first-of-type,th.finance:first-of-type{border-left:2px solid #0f172a;}
tfoot td{background:#0f172a;color:#fff;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}
.notes{margin-top:6px;display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#0f172a;border:1.5px solid #94a3b8;padding:6px 10px;background:#f8fafc;border-radius:5px;break-inside:avoid;}
.settlement{margin-top:6px;display:grid;grid-template-columns:1fr 1.15fr 1.15fr 1.35fr;gap:8px;break-inside:avoid;}
.s-card{border:1.5px solid #94a3b8;background:#f8fafc;border-radius:6px;padding:7px 10px;}
.s-card.company{border-color:#d97706;background:#fffbeb;}
.s-card.personal{border-color:#0284c7;background:#f0f9ff;}
.s-card.final{border:2.5px solid #059669;background:#dcfce7;}
.s-lbl{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.03em;color:#475569;margin-bottom:2px;}
.s-card.company .s-lbl{color:#92400e;}
.s-card.personal .s-lbl{color:#075985;}
.s-card.final .s-lbl{color:#065f46;}
.s-val{font-size:16px;font-weight:900;font-variant-numeric:tabular-nums;color:#0f172a;line-height:1.15;}
.s-card.company .s-val{color:#b45309;}
.s-card.personal .s-val{color:#0369a1;}
.s-card.final .s-val{font-size:20px;color:#064e3b;}
.s-sub{font-size:10.5px;font-weight:700;color:#334155;margin-top:3px;line-height:1.25;}
@media print{button{display:none!important}}
</style></head><body>
<div class="hdr">
  <div class="hdr-date">Sana: ${escapeHtml(date)}</div>
  <div class="hdr-worker">Xodim: ${escapeHtml(workerDisplayName)}</div>
  <div class="hdr-meta">${escapeHtml(branchLabel)} · ${rows.length} ta mijoz<br/>Dasturchi: MuzaffarZed</div>
</div>
<table><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody><tfoot><tr>${footCells}</tr></tfoot></table>
<div class="notes"><span>Jami sotuv: <b>${escapeHtml(fmtMoney(totals.summa))}</b> · Click: <b>${escapeHtml(fmtMoney(totals.click))}</b> · Bugungi qarz: <b>${escapeHtml(fmtMoney(totals.qarz))}</b> · Eski to'lov: <b>${escapeHtml(fmtMoney(totals.eskiQarzTolovi))}</b> · Hozirgi jami qarz: <b>${escapeHtml(fmtMoney(totals.customerBalance))}</b></span><span>Imzo: ______________</span></div>
<div class="settlement">
  <div class="s-card">
    <div class="s-lbl">Naqd tushum</div>
    <div class="s-val">${escapeHtml(fmtMoney(totals.naqd))}</div>
    <div class="s-sub">${cashSettlement.cashRefunds > 0 ? `Naqd vozvrat: -${escapeHtml(fmtMoney(cashSettlement.cashRefunds))}` : "Kassaga kirgan naqd pul"}</div>
  </div>
  <div class="s-card company">
    <div class="s-lbl">Ishxona rasxodi (Budjet)</div>
    <div class="s-val">${cashSettlement.companyExp > 0 ? `-${escapeHtml(fmtMoney(cashSettlement.companyExp))}` : "0 so'm"}</div>
    <div class="s-sub">${companyExpBreakdown ? escapeHtml(companyExpBreakdown) : "Kiritilmagan"}</div>
  </div>
  <div class="s-card personal">
    <div class="s-lbl">O'zim uchun (Shaxsiy)</div>
    <div class="s-val">${cashSettlement.personalExp > 0 ? `-${escapeHtml(fmtMoney(cashSettlement.personalExp))}` : "0 so'm"}</div>
    <div class="s-sub">${personalExpBreakdown ? escapeHtml(personalExpBreakdown) : "Kiritilmagan"}</div>
  </div>
  <div class="s-card final">
    <div class="s-lbl">Tayyor topshiriladigan pul</div>
    <div class="s-val">${escapeHtml(fmtMoney(netCashReady))}</div>
    <div class="s-sub">${escapeHtml(fmtPlain(totals.naqd))} - ${escapeHtml(fmtPlain(cashSettlement.companyExp + cashSettlement.personalExp + cashSettlement.cashRefunds))} = ${escapeHtml(fmtPlain(netCashReady))}</div>
  </div>
</div>
<script>window.onload=function(){try{window.print()}catch(e){}}</script>
</body></html>`;
        const ok = printHtmlDocument(html, `Kunlik hisobot ${date}`);
        if (ok) toast.success("Chop etish oynasi ochildi");
        else toast.error("Chop etish oynasini ochib bo'lmadi");
      } else {
        const netCashReadyPdf =
          totals.naqd -
          cashSettlement.companyExp -
          cashSettlement.personalExp -
          cashSettlement.cashRefunds;
        await exportPdfReport({
          title: "Kunlik hisobot",
          subtitle: `${branchLabel} · ${rows.length} ta mijoz`,
          ledgerHeaderDate: `Sana: ${date}`,
          ledgerWorkerName: workerDisplayName,
          ledgerSettlement: {
            naqdTotal: totals.naqd,
            companyTotal: cashSettlement.companyExp,
            personalTotal: cashSettlement.personalExp,
            cashRefundsTotal: cashSettlement.cashRefunds,
            netCashReady: netCashReadyPdf,
            companyItems: cashSettlement.companyItems.map((e) => ({
              category: e.category,
              amount: e.amount,
              note: e.note,
              workerName: e.worker_name,
            })),
            personalItems: cashSettlement.personalItems.map((e) => ({
              category: e.category,
              amount: e.amount,
              note: e.note,
              workerName: e.worker_name,
            })),
          },
          ledgerSettlementLines: [
            `Naqd: ${fmtMoney(totals.naqd)}`,
            `Ishxona rasxodi: -${fmtMoney(cashSettlement.companyExp)}`,
            `O'zim uchun: -${fmtMoney(cashSettlement.personalExp)}`,
            ...(cashSettlement.cashRefunds > 0 ? [`Naqd vozvrat: -${fmtMoney(cashSettlement.cashRefunds)}`] : []),
            `Tayyor topshiriladigan pul: ${fmtMoney(netCashReadyPdf)}`,
          ],
          columns: cols,
          rows: buildExportRows(false),
          filename: `${file}.pdf`,
          orientation: "landscape",
          layout: "ledger",
          kpis: [
            { label: "Jami sotuv", value: fmtMoney(totals.summa), tone: "success" },
            { label: "Naqd", value: fmtMoney(totals.naqd) },
            { label: "Click", value: fmtMoney(totals.click) },
            {
              label: "Bugungi qarz",
              value: fmtMoney(totals.qarz),
              tone: totals.qarz > 0 ? "warning" : "default",
            },
            { label: "Eski to'lov", value: fmtMoney(totals.eskiQarzTolovi), tone: "success" },
            {
              label: "Hozirgi qarz",
              value: fmtMoney(totals.customerBalance),
              tone: totals.customerBalance > 0 ? "warning" : "default",
            },
          ],
        });
        toast.success("Katakli PDF saqlandi");
      }
    } catch (err) {
      toast.error((err as Error).message || "Eksport xatosi");
    } finally {
      setExportingFormat(null);
    }
  };

  exportNowRef.current = exportNow;
  useEffect(() => {
    const onExternalExport = (ev: Event) => {
      const fmt = (ev as CustomEvent<{ format?: "pdf" | "csv" | "print" }>).detail?.format;
      if (fmt) {
        void exportNowRef.current(fmt);
      }
    };
    window.addEventListener("savdopro:daily-export", onExternalExport);
    return () => window.removeEventListener("savdopro:daily-export", onExternalExport);
  }, []);

  const kpis = [
    { label: "Jami sotuv", value: totals.summa, tone: "primary" as const },
    { label: "Naqd", value: totals.naqd, tone: "success" as const },
    { label: "Click", value: totals.click, tone: "info" as const },
    { label: "Bugungi qarz", value: totals.qarz, tone: "danger" as const },
    { label: "Eski qarz to'lovi", value: totals.eskiQarzTolovi, tone: "success" as const },
    { label: "Hozirgi qarz", value: totals.customerBalance, tone: "warning" as const },
  ];

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b bg-background/90 px-3 py-3 backdrop-blur lg:px-6 lg:py-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">
              Kunlik grafik va hisobot
            </h1>
            <div className="text-xs text-muted-foreground sm:text-sm truncate">
              {date} · {branchLabel} · {rows.length} ta mijoz · Ish kuni: 02:00 — 02:00
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            <Button
              size="sm"
              disabled={exportingFormat !== null}
              onClick={() => void exportNow("pdf")}
              className="gap-1.5 h-8 px-2.5 text-xs"
            >
              {exportingFormat === "pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              <span>PDF (Katakli)</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={exportingFormat !== null}
              onClick={() => void exportNow("print")}
              className="gap-1.5 h-8 px-2.5 text-xs"
            >
              {exportingFormat === "print" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Chop etish</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={exportingFormat !== null}
              onClick={() => void exportNow("csv")}
              className="gap-1.5 h-8 px-2.5 text-xs"
            >
              {exportingFormat === "csv" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>CSV</span>
            </Button>
          </div>
        </div>
      )}

      <div className={cn("space-y-3", !embedded && "px-3 lg:px-6 pb-24")}>
        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[230px_220px_200px_auto] gap-2 items-end">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">Savdo kuni (02:00 gacha)</Label>
              {date !== currentBusinessDay && (
                <button
                  type="button"
                  onClick={() => setDate(currentBusinessDay)}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Bugunga qaytish
                </button>
              )}
            </div>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value || currentBusinessDay)} className="h-9 text-xs" />
          </div>

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Ustunlar (mahsulotlar)</Label>
            <Select value={colScope} onValueChange={(v) => setColScope(v as ColumnScope)}>
              <SelectTrigger className="h-9 text-xs">
                <Filter className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sold">Faqat sotilganlar (ixcham)</SelectItem>
                <SelectItem value="pinned">⭐ Belgilanganlar</SelectItem>
                <SelectItem value="chart">📊 Grafikdagilar</SelectItem>
                <SelectItem value="all_chart_and_sold">Sotilgan + Grafikdagilar</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isSuperAdmin && branches.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Filial</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger className="h-9 text-xs">
                  <Building2 className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Barcha filiallar</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {embedded && (
            <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-end">
              <Button
                type="button"
                size="sm"
                disabled={exportingFormat !== null}
                onClick={() => void exportNow("pdf")}
                className="h-9 gap-1.5 text-xs font-semibold px-2.5"
              >
                {exportingFormat === "pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <FileText className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">PDF</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={exportingFormat !== null}
                onClick={() => void exportNow("print")}
                className="h-9 gap-1.5 text-xs px-2.5"
              >
                {exportingFormat === "print" ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <Printer className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">Chop</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={exportingFormat !== null}
                onClick={() => void exportNow("csv")}
                className="h-9 gap-1.5 text-xs px-2.5"
              >
                {exportingFormat === "csv" ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <Download className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">CSV</span>
              </Button>
            </div>
          )}
        </div>

        {/* Unassigned sales recovery alert */}
        <UnassignedSalesRepair />

        {/* KPI cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {kpis.map((k) => (
            <div
              key={k.label}
              className={cn(
                "rounded-xl border p-2.5 text-center",
                k.tone === "primary" && "border-primary/30 bg-primary/5",
                k.tone === "success" && "border-emerald-500/30 bg-emerald-500/5",
                k.tone === "info" && "border-sky-500/30 bg-sky-500/5",
                k.tone === "danger" && "border-rose-500/30 bg-rose-500/5",
                k.tone === "warning" && "border-amber-500/30 bg-amber-500/5"
              )}
            >
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">
                {k.label}
              </div>
              <div
                className={cn(
                  "mt-1 text-xs sm:text-sm font-mono font-semibold tabular-nums",
                  k.tone === "primary" && "text-primary",
                  k.tone === "success" && "text-emerald-600 dark:text-emerald-400",
                  k.tone === "info" && "text-sky-600 dark:text-sky-400",
                  k.tone === "danger" && "text-rose-600 dark:text-rose-400",
                  k.tone === "warning" && "text-amber-600 dark:text-amber-400"
                )}
              >
                {fmtMoney(k.value)}
              </div>
            </div>
          ))}
        </div>

        {/* Avtomatik Kassa & Rasxodlar Hisob-kitobi */}
        <div className="rounded-xl border border-emerald-500/35 bg-card p-3 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
            <span className="text-xs sm:text-sm font-semibold text-foreground">
              👤 Xodim: <b className="text-primary">{workerDisplayName}</b>
            </span>
            <span className="text-[11px] text-muted-foreground">
              Kassa va rasxodlar hisob-kitobi
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Naqd tushum</div>
              <div className="mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums text-foreground">
                {fmtMoney(totals.naqd)}
              </div>
              {cashSettlement.cashRefunds > 0 && (
                <div className="mt-0.5 text-xs font-mono font-semibold text-rose-600 dark:text-rose-400">
                  Naqd vozvrat: -{fmtMoney(cashSettlement.cashRefunds)}
                </div>
              )}
            </div>
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/8 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                🏢 Ishxona rasxodi
              </div>
              <div className="mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {cashSettlement.companyExp > 0 ? `-${fmtMoney(cashSettlement.companyExp)}` : "0 so'm"}
              </div>
              {cashSettlement.companyItems.length > 0 && (
                <div className="mt-1 text-xs font-medium text-foreground/85 leading-snug">
                  {cashSettlement.companyItems
                    .slice(0, 4)
                    .map((e) => `${e.note ? `${e.category} (${e.note})` : e.category}: ${fmtMoney(e.amount)}`)
                    .join(" · ")}
                </div>
              )}
            </div>
            <div className="rounded-lg border border-sky-500/40 bg-sky-500/8 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                👤 O'zim uchun
              </div>
              <div className="mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums text-sky-700 dark:text-sky-400">
                {cashSettlement.personalExp > 0 ? `-${fmtMoney(cashSettlement.personalExp)}` : "0 so'm"}
              </div>
              {cashSettlement.personalItems.length > 0 && (
                <div className="mt-1 text-xs font-medium text-foreground/85 leading-snug">
                  {cashSettlement.personalItems
                    .slice(0, 4)
                    .map((e) => `${e.note ? `${e.category} (${e.note})` : e.category}: ${fmtMoney(e.amount)}`)
                    .join(" · ")}
                </div>
              )}
            </div>
            <div className="rounded-lg border-2 border-emerald-600/60 bg-emerald-500/12 px-3 py-2 flex flex-col justify-center">
              <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                ✅ Tayyor topshiriladigan pul
              </div>
              <div className="mt-0.5 text-lg sm:text-xl font-mono font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmtMoney(
                  totals.naqd -
                    cashSettlement.companyExp -
                    cashSettlement.personalExp -
                    cashSettlement.cashRefunds
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setCounterOpen(true)}
                className="mt-1.5 h-7 text-[11px] gap-1 border-emerald-600/40 bg-background/70 text-emerald-700 dark:text-emerald-300 w-fit"
              >
                <Calculator className="h-3 w-3" /> Pul sanash (Kupyura)
              </Button>
            </div>
          </div>
        </div>

        {/* Pivot table */}
        <div className="rounded-xl border overflow-x-auto bg-card/50">
          {rows.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Tanlangan kunda ({date}) sotuv yoki to'lov yo'q
            </div>
          ) : (
            <table className="w-full text-xs border-collapse [&_th]:border [&_td]:border [&_th]:border-border/70 [&_td]:border-border/50">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-2 text-center font-semibold w-8 sticky left-0 z-10 bg-muted">#</th>
                  <th className="px-2 py-2 text-left font-semibold sticky left-8 z-10 bg-muted min-w-[130px]">Mijoz</th>
                  {productOrder.map((p) => (
                    <th key={p.name} className="px-1.5 py-2 text-center font-medium whitespace-nowrap">
                      {p.name}{" "}
                      <span className="text-[10px] text-muted-foreground/70">({p.unit})</span>
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right font-semibold bg-muted border-l-2 border-l-primary/40">SUMMA</th>
                  <th className="px-2 py-2 text-right font-semibold text-emerald-400">NAQD</th>
                  <th className="px-2 py-2 text-right font-semibold text-sky-400">CLICK</th>
                  <th className="px-2 py-2 text-right font-semibold text-rose-400">QARZ</th>
                  <th className="px-2 py-2 text-right font-medium">ESKI QARZ</th>
                  <th className="px-2 py-2 text-right font-medium text-emerald-400 whitespace-nowrap">
                    ESKI QARZ TO'LOVI
                  </th>
                  <th className="px-2 py-2 text-right font-semibold text-amber-400 whitespace-nowrap">
                    HOZIRGI QARZ
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const eskiQarz = r.customerBalance - r.qarz + r.eskiQarzTolovi + r.debtReturns;
                  return (
                  <tr key={r.customerId} className="hover:bg-muted/30">
                    <td className="px-1.5 py-1.5 text-center font-mono text-muted-foreground sticky left-0 bg-card">{i + 1}</td>
                    <td className="px-2 py-1.5 font-medium whitespace-nowrap max-w-[160px] truncate sticky left-8 bg-card">
                      {r.customerName}
                    </td>
                      {productOrder.map((p) => {
                        const txt = formatUnitMapText(r.productUnits.get(p.name), p.unit, false);
                        const hasKg = Boolean(r.productUnits.get(p.name)?.kg && p.unit !== "kg");
                        return (
                          <td
                            key={p.name}
                            className={cn(
                              "px-2 py-2 text-right tabular-nums font-mono whitespace-nowrap",
                              hasKg && "text-amber-500 font-semibold"
                            )}
                          >
                            {txt ? txt : <span className="text-muted-foreground/30">—</span>}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-right tabular-nums font-mono font-semibold bg-muted/20 border-l-2 border-l-primary/40">
                        {r.summa ? fmtMoney(r.summa) : <span className="text-muted-foreground/30">—</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-emerald-400">
                        {r.naqd ? fmtMoney(r.naqd) : <span className="text-muted-foreground/30">—</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-sky-400">
                        {r.click ? fmtMoney(r.click) : <span className="text-muted-foreground/30">—</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-rose-400">
                        {r.qarz ? fmtMoney(r.qarz) : <span className="text-muted-foreground/30">—</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-muted-foreground">
                        {eskiQarz ? fmtMoney(eskiQarz) : <span className="text-muted-foreground/30">—</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-emerald-400">
                        {r.eskiQarzTolovi ? (
                          fmtMoney(r.eskiQarzTolovi)
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-mono text-amber-400 font-medium">
                        {r.customerBalance ? (
                          fmtMoney(r.customerBalance)
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t-2 border-primary/40 bg-muted/60 font-semibold">
                  <td className="px-2 py-2"></td>
                  <td className="px-2 py-2">JAMI</td>
                  {productOrder.map((p) => {
                    const totTxt = formatUnitMapText(totals.productUnits.get(p.name), p.unit, false);
                    return (
                      <td key={p.name} className="px-2 py-2 text-right tabular-nums font-mono whitespace-nowrap">
                        {totTxt}
                      </td>
                    );
                  })}
                  <td className="px-2 py-2 text-right tabular-nums font-mono">{fmtMoney(totals.summa)}</td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono text-emerald-400">
                    {fmtMoney(totals.naqd)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono text-sky-400">
                    {fmtMoney(totals.click)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono text-rose-400">
                    {fmtMoney(totals.qarz)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono">{fmtMoney(totals.eskiQarz)}</td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono text-emerald-400">
                    {fmtMoney(totals.eskiQarzTolovi)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-mono text-amber-400">
                    {fmtMoney(totals.customerBalance)}
                  </td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
        <div className="text-center text-[10px] text-muted-foreground/40 pt-2 pb-2 select-none pointer-events-none">
          Dasturchi: MuzaffarZed
        </div>
      </div>

      <CashCounterDialog
        open={counterOpen}
        onOpenChange={setCounterOpen}
        expectedCash={
          totals.naqd -
          cashSettlement.companyExp -
          cashSettlement.personalExp -
          cashSettlement.cashRefunds
        }
      />
    </div>
  );
}
