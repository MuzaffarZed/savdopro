import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  ArrowUpRight,
  Wallet,
  Bot,
  Send,
  Building2,
  Receipt,
  RotateCcw,
  User,
  AlertTriangle,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { fmtDate, fmtMoney, fmtNum, getProductUnit, localDateISO } from "@/lib/format";
import { useBusinessDayRollover } from "@/lib/use-business-day";
import { dayBoundsMs, roundQty } from "@/lib/accounting";
import {
  compareProductsOrder,
  createLocalCashHandover,
  deleteLocalCashHandover,
  listLocalAuditLogs,
  listLocalCashHandovers,
  listLocalExpenses,
  listLocalReturns,
  listLocalSales,
  listLocalShifts,
  listLocalTelegramOrders,
} from "@/lib/local-db";
import {
  loadTelegramSettings,
  saveTelegramSettings,
  sendBossTelegramSummary,
} from "@/lib/telegram-service";
import {
  fetchNetworkOverview,
  fetchSuperAdminOverview,
  pushLocalChangesToNetwork,
  type SuperAdminOverviewPayload,
} from "@/lib/network-sync";
import { exportPdfReport, type PdfReportColumn } from "@/lib/pdf-report";
import { analyzeLocalBusinessOffline } from "@/lib/offline-ai";
import { useFeatureFlags } from "@/lib/feature-settings";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/boss")({
  component: BossMonitorPage,
});

function timeAgoLabel(iso: string | null): string {
  if (!iso) return "Aloqa yo'q";
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return "Hozirgina";
  if (diffMin < 60) return `${diffMin} daqiqa oldin`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs} soat oldin`;
  return fmtDate(iso);
}

function isOnlineRecently(iso: string | null): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < 15 * 60 * 1000;
}

function BossMonitorPage() {
  const features = useFeatureFlags();
  const [date, setDate] = useState<string>(() => localDateISO());
  const currentBusinessDay = useBusinessDayRollover(date, (next) => {
    setDate((prev) => (prev === "all" ? prev : next));
  });
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<"visits" | "grid" | "charts" | "inkasso" | "radar">("visits");
  const [syncing, setSyncing] = useState(false);
  const [showChannelPin, setShowChannelPin] = useState(false);
  const [showAuthLogs, setShowAuthLogs] = useState(false);

  // Boss Telegram Reporting Settings
  const [tgBossOpen, setTgBossOpen] = useState(false);
  const [tgSettings, setTgSettings] = useState(() => loadTelegramSettings());
  const [sendingBossReport, setSendingBossReport] = useState(false);

  // Inkasso (Worker cash handovers)
  const [handoverWorkerId, setHandoverWorkerId] = useState("");
  const [handoverAmount, setHandoverAmount] = useState("");
  const [handoverNote, setHandoverNote] = useState("");
  const [handoverBusy, setHandoverBusy] = useState(false);

  const { data: localHandovers = [], refetch: refetchHandovers } = useQuery({
    queryKey: ["cash-handovers"],
    queryFn: listLocalCashHandovers,
  });

  // Glavni Admin (Master Password & All Stores Inspector)
  const [adminOpen, setAdminOpen] = useState(false);
  const [masterPassInput, setMasterPassInput] = useState("");
  const [adminNeedsSetup, setAdminNeedsSetup] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminData, setAdminData] = useState<SuperAdminOverviewPayload | null>(null);
  const [adminTab, setAdminTab] = useState<"stores" | "logs">("stores");
  const [resetPinTarget, setResetPinTarget] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState("");

  const openMasterAdminModal = async () => {
    setAdminOpen(true);
    if (!adminData?.ok) {
      setAdminBusy(true);
      try {
        const probe = await fetchSuperAdminOverview({ masterPassword: "check_master_exists", mode: "inspect" });
        setAdminNeedsSetup(probe.hasMaster === false);
      } finally {
        setAdminBusy(false);
      }
    }
  };

  const submitMasterAdminAuth = async (mode: "inspect" | "setup" | "reset_store_pin" | "delete_store", targetCode?: string, newPin?: string) => {
    setAdminBusy(true);
    try {
      const res = await fetchSuperAdminOverview({
        masterPassword: masterPassInput,
        mode,
        targetCode,
        newStorePin: newPin,
      });
      if (!res.ok) {
        if (res.hasMaster === false) setAdminNeedsSetup(true);
        toast.error(res.error || "Glavni Admin paroli noto'g'ri");
        return;
      }
      setAdminNeedsSetup(false);
      setAdminData(res);
      if (mode === "setup") toast.success("Glavni Admin kaliti saqlandi!");
      if (mode === "reset_store_pin") {
        setResetPinTarget(null);
        setResetPinValue("");
        toast.success(`"${targetCode}" paroli yangilandi`);
      }
      if (mode === "delete_store") {
        toast.success(`"${targetCode}" do'koni o'chirildi`);
      }
    } finally {
      setAdminBusy(false);
    }
  };

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["boss-network-overview", date, selectedWorkerId],
    queryFn: () => fetchNetworkOverview({ date, workerId: selectedWorkerId }),
    refetchInterval: 20000,
  });

  const [expFromMs, expToMs] = useMemo(
    () => (date && date !== "all" ? dayBoundsMs(date) : [undefined, undefined]),
    [date]
  );

  const { data: localExpenses = [] } = useQuery({
    queryKey: ["boss-expenses", date],
    queryFn: () => listLocalExpenses({ fromTs: expFromMs, toTs: expToMs }),
  });

  const { data: localReturns = [] } = useQuery({
    queryKey: ["boss-returns", date],
    queryFn: () => listLocalReturns({ fromTs: expFromMs, toTs: expToMs }),
  });

  const { data: localAllSales = [] } = useQuery({
    queryKey: ["boss-radar-sales", date],
    queryFn: () => listLocalSales({ fromTs: expFromMs, toTs: expToMs, includeRolledBack: true }),
  });

  const { data: localShifts = [] } = useQuery({
    queryKey: ["boss-radar-shifts"],
    queryFn: listLocalShifts,
  });

  const { data: localTgOrders = [] } = useQuery({
    queryKey: ["boss-radar-tg-orders"],
    queryFn: () => listLocalTelegramOrders(),
  });

  const { data: localAuditLogs = [] } = useQuery({
    queryKey: ["boss-radar-audit-logs"],
    queryFn: listLocalAuditLogs,
  });

  const dayExpenses = useMemo(() => {
    const remote = data?.expenses ?? [];
    if (remote.length > 0 && data?.source !== "local") return remote;
    return localExpenses;
  }, [data?.expenses, data?.source, localExpenses]);

  const dayReturns = useMemo(() => {
    const remote = data?.returns ?? [];
    if (remote.length > 0 && data?.source !== "local") return remote;
    return localReturns;
  }, [data?.returns, data?.source, localReturns]);

  const handovers = useMemo(() => {
    const mergedMap = new Map<string, (typeof localHandovers)[number]>();
    for (const h of data?.cashHandovers ?? []) mergedMap.set(h.id, h);
    for (const h of localHandovers) if (!mergedMap.has(h.id)) mergedMap.set(h.id, h);
    const list = Array.from(mergedMap.values()).filter((h) => !h.deleted_at);
    if (!date || date === "all") return list;
    return list.filter((h) => localDateISO(h.created_at) === date);
  }, [data?.cashHandovers, localHandovers, date]);

  const handleForceRefresh = async () => {
    setSyncing(true);
    try {
      await pushLocalChangesToNetwork({ silent: true });
      await refetch();
      toast.success("Ma'lumotlar yangilandi");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const workers = data?.workers ?? [];
  const sales = data?.sales ?? [];
  const payments = data?.payments ?? [];
  const customers = data?.customers ?? [];
  const products = data?.products ?? [];

  const radarAlerts = useMemo(() => {
    type RadarItem = {
      id: string;
      severity: "danger" | "warning" | "info";
      kindLabel: string;
      title: string;
      detail: string;
      time: string;
    };
    const items: RadarItem[] = [];
    const matchesDate = (iso: string | null | undefined) => {
      if (!iso) return false;
      if (!date || date === "all") return true;
      return localDateISO(iso) === date;
    };

    const rolledIds = new Set<string>();
    const prodSellMap = new Map(products.map((p) => [p.id, Number(p.sell_price || 0)]));

    for (const s of localAllSales) {
      if (s.status === "rolled_back" || s.deleted_at) {
        rolledIds.add(s.id);
        items.push({
          id: `rb-${s.id}`,
          severity: "danger",
          kindLabel: "Bekor qilingan sotuv",
          title: `${s.customer_name || "Noma'lum mijoz"} · ${fmtMoney(s.total_sale)}`,
          detail: `Xodim: ${s.cashier_name || "—"} · ${s.items.length} xil tovar (${s.note || "izohsiz"})`,
          time: s.deleted_at || s.created_at,
        });
        continue;
      }
      if (Number(s.discount_amount || 0) > 0) {
        items.push({
          id: `disc-${s.id}`,
          severity: "warning",
          kindLabel: "Chegirma qilingan",
          title: `${s.customer_name || "Mijoz"} · Chegirma: ${fmtMoney(s.discount_amount)}`,
          detail: `Jami: ${fmtMoney(s.total_sale)} · Xodim: ${s.cashier_name || "—"}`,
          time: s.created_at,
        });
      }
      for (const it of s.items ?? []) {
        if (it.cost_price > 0 && it.sell_price < it.cost_price) {
          items.push({
            id: `loss-${s.id}-${it.id}`,
            severity: "danger",
            kindLabel: "Tannarxdan arzon",
            title: `${it.product_name} (${s.customer_name || "Mijoz"})`,
            detail: `Sotildi: ${fmtMoney(it.sell_price)} · Tannarx: ${fmtMoney(it.cost_price)} · Xodim: ${s.cashier_name}`,
            time: s.created_at,
          });
        } else {
          const catPrice = prodSellMap.get(it.product_id) ?? 0;
          if (catPrice > 0 && it.unit !== "kg" && it.sell_price < catPrice * 0.85) {
            items.push({
              id: `drop-${s.id}-${it.id}`,
              severity: "warning",
              kindLabel: "Narx tushirilgan (-15%+)",
              title: `${it.product_name} -> ${fmtMoney(it.sell_price)}`,
              detail: `Katalog narxi: ${fmtMoney(catPrice)} · Mijoz: ${s.customer_name || "—"} · ${s.cashier_name}`,
              time: s.created_at,
            });
          }
        }
      }
    }

    for (const log of localAuditLogs) {
      if (log.table_name === "sales" && log.action === "DELETE" && (!log.record_id || !rolledIds.has(log.record_id)) && matchesDate(log.changed_at)) {
        items.push({
          id: `aud-${log.id}`,
          severity: "danger",
          kindLabel: "Audit: Sotuv o'chirildi",
          title: `Chek #${(log.record_id || "").slice(0, 8)}`,
          detail: `Kim: ${log.actor_name || log.actor_id || "—"}`,
          time: log.changed_at,
        });
      }
    }

    for (const sh of localShifts) {
      const refIso = sh.closed_at || sh.opened_at;
      if (!matchesDate(refIso)) continue;
      if (sh.difference !== null && Math.abs(Number(sh.difference)) >= 1000) {
        const diff = Number(sh.difference);
        items.push({
          id: `sh-${sh.id}`,
          severity: diff < 0 ? "danger" : "warning",
          kindLabel: "Kassa farqi (Smena)",
          title: `${sh.cashier_name}: ${diff > 0 ? "+" : ""}${fmtMoney(diff)}`,
          detail: `Kutilgan: ${fmtMoney(sh.expected_cash ?? 0)} · Haqiqiy: ${fmtMoney(sh.closing_cash ?? 0)}`,
          time: refIso,
        });
      }
    }

    for (const tg of localTgOrders) {
      if (tg.status === "cancelled" && matchesDate(tg.cancelled_at || tg.created_at)) {
        items.push({
          id: `tgc-${tg.id}`,
          severity: "info",
          kindLabel: "Telegram bekor",
          title: `${tg.customer_name} (${tg.items.length} xil · ${fmtMoney(tg.total_amount)})`,
          detail: tg.cancel_reason || "Mijoz bot orqali bekor qildi",
          time: tg.cancelled_at || tg.created_at,
        });
      }
    }

    const aiInsights = analyzeLocalBusinessOffline({
      products: products as any,
      customers: customers as any,
      sales: localAllSales,
      payments: payments as any,
      expenses: dayExpenses as any,
      returns: dayReturns as any,
      telegramOrders: localTgOrders,
    });
    for (const risk of aiInsights.creditRisks) {
      if (risk.level === "high") {
        items.push({
          id: `risk-${risk.customer.id}`,
          severity: "warning",
          kindLabel: `AI Qarz xavfi (${risk.score})`,
          title: `${risk.customer.name} · ${fmtMoney(risk.customer.balance)}`,
          detail: risk.reasons.join(" · "),
          time: risk.customer.debt_promise_date ? `${risk.customer.debt_promise_date}T12:00:00` : new Date().toISOString(),
        });
      }
    }
    for (const anom of aiInsights.anomalyAlerts) {
      if (matchesDate(anom.time)) {
        items.push({
          id: anom.id,
          severity: anom.severity,
          kindLabel: anom.kind === "debt_spike" ? "AI Qarz sakrashi" : "AI Tungi sotuv",
          title: anom.title,
          detail: anom.detail,
          time: anom.time,
        });
      }
    }

    return items.sort((a, b) => b.time.localeCompare(a.time));
  }, [localAllSales, localAuditLogs, localShifts, localTgOrders, products, customers, payments, dayExpenses, dayReturns, date]);

  const duplicateWorkerNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of workers) {
      const k = w.workerName.trim().toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return new Set(Array.from(counts.entries()).filter(([, c]) => c > 1).map(([k]) => k));
  }, [workers]);

  const formatWorkerTag = (wId: string, wName: string) => {
    const shortId = wId === "local-owner" ? "eski" : wId.slice(-4);
    return duplicateWorkerNames.has(wName.trim().toLowerCase()) ? `${wName} (#${shortId})` : wName;
  };

  const selectedWorker = useMemo(
    () => (selectedWorkerId === "all" ? null : workers.find((w) => w.workerId === selectedWorkerId) ?? null),
    [workers, selectedWorkerId]
  );

  const totals = useMemo(() => {
    const rev = sales.reduce((s, x) => s + Number(x.total_sale || 0), 0);
    const cash = payments.filter((p) => p.method === "cash").reduce((s, p) => s + Number(p.amount || 0), 0);
    const click = payments.filter((p) => p.method === "click").reduce((s, p) => s + Number(p.amount || 0), 0);
    const debt = sales.reduce((s, x) => s + Number(x.remaining_debt || 0), 0);
    const visitedCustomers = new Set(sales.map((s) => s.customer_id).filter(Boolean)).size;
    return { rev, cash, click, debt, count: sales.length, visitedCustomers };
  }, [sales, payments]);

  // Matrix for Selected Worker(s): Customers x Ordered Products
  const matrixData = useMemo(() => {
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const soldProdNames = new Set<string>();
    const prodMeta = new Map<string, { name: string; unit?: string | null; pinned?: boolean; sort_order?: number; created_at?: string }>();
    for (const p of products) {
      prodMeta.set(p.name, p);
    }
    for (const s of sales) {
      for (const it of s.items ?? []) {
        soldProdNames.add(it.product_name);
        if (!prodMeta.has(it.product_name)) {
          prodMeta.set(it.product_name, { name: it.product_name, unit: it.unit, pinned: false });
        }
      }
    }
    const orderedProducts = Array.from(soldProdNames)
      .map((name) => {
        const m = prodMeta.get(name);
        return {
          name,
          unit: getProductUnit(name, null, m?.unit),
          pinned: m?.pinned,
          sort_order: m?.sort_order,
          created_at: m?.created_at,
        };
      })
      .sort(compareProductsOrder);

    type MatrixRow = {
      customerId: string;
      customerName: string;
      workersLabel: string;
      qtyMap: Map<string, number>;
      summa: number;
      naqd: number;
      click: number;
      qarz: number;
      eskiQarz: number;
      eskiTolov: number;
      hozirgiQarz: number;
    };

    const byCust = new Map<string, MatrixRow>();
    const workerNamesByCust = new Map<string, Set<string>>();

    for (const s of sales) {
      const cid = s.customer_id || `sale_${s.id}`;
      let row = byCust.get(cid);
      if (!row) {
        const cObj = s.customer_id ? custMap.get(s.customer_id) : undefined;
        row = {
          customerId: cid,
          customerName: cObj?.name ?? s.customer_name ?? "Mijoz",
          workersLabel: "",
          qtyMap: new Map(),
          summa: 0,
          naqd: 0,
          click: 0,
          qarz: 0,
          eskiQarz: 0,
          eskiTolov: 0,
          hozirgiQarz: cObj?.balance ?? 0,
        };
        byCust.set(cid, row);
      }
      if (!workerNamesByCust.has(cid)) workerNamesByCust.set(cid, new Set());
      workerNamesByCust.get(cid)!.add(s.worker_name || s.cashier_name || "Ishchi");

      row.summa += Number(s.total_sale || 0);
      for (const it of s.items ?? []) {
        row.qtyMap.set(it.product_name, roundQty((row.qtyMap.get(it.product_name) ?? 0) + Number(it.quantity || 0)));
      }
    }

    for (const p of payments) {
      const cid = p.customer_id || `pay_${p.id}`;
      let row = byCust.get(cid);
      if (!row) {
        const cObj = p.customer_id ? custMap.get(p.customer_id) : undefined;
        row = {
          customerId: cid,
          customerName: cObj?.name ?? p.customer_name ?? "Mijoz",
          workersLabel: p.worker_name || "Ishchi",
          qtyMap: new Map(),
          summa: 0,
          naqd: 0,
          click: 0,
          qarz: 0,
          eskiQarz: 0,
          eskiTolov: 0,
          hozirgiQarz: cObj?.balance ?? 0,
        };
        byCust.set(cid, row);
      }
      if (!workerNamesByCust.has(cid)) workerNamesByCust.set(cid, new Set());
      workerNamesByCust.get(cid)!.add(p.worker_name || "Ishchi");
      const amt = Number(p.amount || 0);
      if (p.method === "click") row.click += amt;
      else row.naqd += amt;
    }

    const rows = Array.from(byCust.values()).map((r) => {
      const paid = r.naqd + r.click;
      r.qarz = Math.max(0, r.summa - paid);
      r.eskiTolov = Math.max(0, paid - r.summa);
      r.eskiQarz = r.hozirgiQarz - r.qarz + r.eskiTolov;
      r.workersLabel = Array.from(workerNamesByCust.get(r.customerId) ?? []).join(", ");
      return r;
    });

    return { orderedProducts, rows };
  }, [sales, payments, customers, products]);

  const workerChartData = useMemo(
    () =>
      workers
        .filter((w) => w.totalSales > 0 || w.cashPaid > 0 || w.clickPaid > 0)
        .map((w) => ({
          name: w.workerName,
          Naqd: w.cashPaid,
          Click: w.clickPaid,
          Qarz: w.totalDebt,
          Jami: w.totalSales,
        })),
    [workers]
  );

  const exportBossPdf = async () => {
    if (matrixData.rows.length === 0) {
      toast.info("PDF uchun ushbu bo'limda hali sotuv yo'q");
      return;
    }
    const cols: PdfReportColumn[] = [
      { header: "#", key: "n", align: "center", columnGroup: "index", noTotal: true },
      { header: "Mijoz", key: "mijoz", align: "left", columnGroup: "customer" },
      ...(selectedWorkerId === "all"
        ? [{ header: "Ishchi", key: "ishchi", align: "left" as const, columnGroup: "customer" as const }]
        : []),
      ...matrixData.orderedProducts.map((p) => ({
        header: p.name.toLowerCase().includes(p.unit.toLowerCase()) || p.unit === "dona" ? p.name : `${p.name}\n(${p.unit})`,
        key: `p_${p.name}`,
        align: "center" as const,
        number: true,
        columnGroup: "product" as const,
      })),
      { header: "SUMMA", key: "summa", money: true, columnGroup: "finance" },
      { header: "NAQD", key: "naqd", money: true, columnGroup: "finance" },
      { header: "CLICK", key: "click", money: true, columnGroup: "finance" },
      { header: "QARZ", key: "qarz", money: true, columnGroup: "finance" },
      { header: "HOZIRGI QARZ", key: "hozirgi_qarz", money: true, columnGroup: "finance" },
    ];

    const pdfRows = matrixData.rows.map((r, idx) => {
      const obj: Record<string, unknown> = {
        n: idx + 1,
        mijoz: r.customerName,
        ...(selectedWorkerId === "all" ? { ishchi: r.workersLabel || "—" } : {}),
        summa: r.summa,
        naqd: r.naqd,
        click: r.click,
        qarz: r.qarz,
        hozirgi_qarz: r.hozirgiQarz,
      };
      for (const p of matrixData.orderedProducts) {
        obj[`p_${p.name}`] = r.qtyMap.get(p.name) || "";
      }
      return obj;
    });

    const totalObj: Record<string, unknown> = {
      n: "JAMI",
      mijoz: `${matrixData.rows.length} mijoz`,
      ...(selectedWorkerId === "all" ? { ishchi: `${workers.length} ishchi` } : {}),
      summa: totals.rev,
      naqd: totals.cash,
      click: totals.click,
      qarz: totals.debt,
      hozirgi_qarz: matrixData.rows.reduce((s, r) => s + r.hozirgiQarz, 0),
    };
    for (const p of matrixData.orderedProducts) {
      totalObj[`p_${p.name}`] = matrixData.rows.reduce((s, r) => roundQty(s + (r.qtyMap.get(p.name) ?? 0)), 0) || "";
    }

    const titleScope = selectedWorker ? `Ishchi: ${selectedWorker.workerName}` : "Barcha ishchilar";
    const dateLabel = date === "all" ? "Barcha vaqt" : date;
    try {
      await exportPdfReport({
        title: `Boshliq Nazorati — ${titleScope}`,
        subtitle: `${dateLabel} · ${sales.length} ta chek · ${totals.visitedCustomers} ta mijoz`,
        columns: cols,
        rows: [...pdfRows, totalObj],
        filename: `Boshliq_${selectedWorker ? selectedWorker.workerName : "Umumiy"}_${dateLabel}.pdf`,
        orientation: "landscape",
        layout: "ledger",
      });
      toast.success("PDF saqlandi");
    } catch (err) {
      toast.error((err as Error).message || "PDF eksportda xatolik");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Boshliq Nazorat Paneli"
        description="Yagona tarmoqdagi barcha ishchilar sotuvlari, kirgan mijozlari va grafiklar"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {data?.source === "server" || data?.source === "supabase" ? (
              <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 gap-1">
                <Wifi className="h-3 w-3" />
                {data.source === "supabase" ? "Bulut (Live)" : "Tarmoq Serveri (Live)"}
              </Badge>
            ) : (
              <Link to="/tarmoq">
                <Badge variant="outline" className="border-amber-500/40 text-amber-400 gap-1 cursor-pointer hover:bg-amber-500/10">
                  <WifiOff className="h-3 w-3" /> Lokal rejim (Tarmoqqa ulanish)
                </Badge>
              </Link>
            )}
            {features.bossTelegramReports && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTgSettings(loadTelegramSettings());
                  setTgBossOpen(true);
                }}
                className="gap-1.5 border-sky-500/40 text-sky-300 hover:bg-sky-500/10"
              >
                <Bot className="h-3.5 w-3.5" />
                Telegram Hisobot
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => void openMasterAdminModal()} className="gap-1.5 border-amber-500/40 text-amber-300 hover:bg-amber-500/10">
              <KeyRound className="h-3.5 w-3.5" />
              Glavni Admin
            </Button>
            <Button size="sm" variant="outline" onClick={handleForceRefresh} disabled={isFetching || syncing}>
              <RefreshCw className={cn("h-4 w-4 mr-1.5", (isFetching || syncing) && "animate-spin")} />
              Yangilash
            </Button>
            <Button size="sm" onClick={exportBossPdf}>
              <Download className="h-4 w-4 mr-1.5" />
              A4 PDF
            </Button>
          </div>
        }
      />

      <div className="p-3 lg:p-6 space-y-5 pb-24 lg:pb-8">
        {/* CURRENT CHANNEL PASSWORD & LOGIN AUDIT STRIP FOR STORE BOSS */}
        {(data?.channelPin || (data?.authLogs && data.authLogs.length > 0)) && (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Lock className="h-4 w-4 text-emerald-400" />
                <span className="font-semibold text-emerald-300">Joriy do'kon paroli:</span>
                {data?.channelPin ? (
                  <button
                    type="button"
                    onClick={() => setShowChannelPin((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-card px-2.5 py-1 font-mono text-xs text-foreground hover:bg-accent"
                  >
                    {showChannelPin ? <EyeOff className="h-3.5 w-3.5 text-emerald-400" /> : <Eye className="h-3.5 w-3.5 text-emerald-400" />}
                    <span>{showChannelPin ? data.channelPin : "••••••"}</span>
                  </button>
                ) : (
                  <span className="text-muted-foreground">Tarmoq bo'limida ko'rinadi</span>
                )}
              </div>
              {data?.authLogs && data.authLogs.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowAuthLogs((v) => !v)}
                  className="h-7 text-xs gap-1.5"
                >
                  <History className="h-3.5 w-3.5" />
                  Kirish tarixi ({data.authLogs.length})
                </Button>
              )}
            </div>

            {showAuthLogs && data?.authLogs && data.authLogs.length > 0 && (
              <div className="rounded-lg border bg-card/80 divide-y max-h-52 overflow-y-auto text-xs">
                {data.authLogs.map((log) => (
                  <div key={log.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant="outline"
                        className={
                          log.status.includes("wrong")
                            ? "border-rose-500/40 text-rose-300 text-[10px]"
                            : "border-emerald-500/40 text-emerald-300 text-[10px]"
                        }
                      >
                        {log.status === "ok"
                          ? "Kirdi"
                          : log.status === "created"
                            ? "Ochdi"
                            : log.status === "password_set"
                              ? "Parol qo'ydi"
                              : log.status === "wrong_password"
                                ? "Xato parol"
                                : log.status}
                      </Badge>
                      <span className="font-medium">{log.actor_name || "Foydalanuvchi"}</span>
                      {log.entered_pin && (
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                          Parol: {log.entered_pin}
                        </code>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(log.created_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {/* Error / Supabase SQL setup hint */}
        {isError && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-amber-300">
                  {(error as Error)?.message?.includes("sp_sync_overview") ||
                  (error as Error)?.message?.includes("Could not find the function")
                    ? "Supabase bulut bazasini 1 marta yoqish kerak"
                    : "Markaziy serverga ulanib bo'lmadi"}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">{(error as Error)?.message}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => {
                    void import("../../../supabase/migrations/20261203030000_savdopro_complete_cloud_setup.sql?raw")
                      .then((m) => navigator.clipboard?.writeText(m.default))
                      .then(() => {
                        toast.success("To'liq SQL kodi nusxalandi! Endi Supabase SQL Editor ga tashlab RUN bosing.");
                      })
                      .catch(() => {
                        toast.error("SQL kodini nusxalab bo'lmadi");
                      });
                  }}
                >
                  1. SQL kodini nusxalash
                </Button>
                <a
                  href="https://supabase.com/dashboard/project/sfxmpcdoqhqewjxprjxb/sql/new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center h-8 px-3 rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-400 text-xs font-medium hover:bg-sky-500/20"
                >
                  2. Supabase SQL Editor ochish
                </a>
                <Link to="/tarmoq">
                  <Button size="sm" variant="outline">Tarmoq</Button>
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* Filter bar */}
        <div className="rounded-xl border bg-card p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={date === "all" ? "" : date}
              onChange={(e) => setDate(e.target.value || currentBusinessDay)}
              className="w-40 h-9 text-sm"
            />
            <Button
              size="sm"
              variant={date === currentBusinessDay ? "default" : "outline"}
              onClick={() => setDate(currentBusinessDay)}
            >
              Bugun
            </Button>
            <Button
              size="sm"
              variant={date === localDateISO(currentBusinessDay, -1) ? "default" : "outline"}
              onClick={() => setDate(localDateISO(currentBusinessDay, -1))}
            >
              Kecha
            </Button>
            <Button
              size="sm"
              variant={date === "all" ? "default" : "outline"}
              onClick={() => setDate("all")}
            >
              Barcha vaqt
            </Button>
            <span className="text-[11px] text-muted-foreground px-1">
              Soat 02:00 yangilanish
            </span>
          </div>
          <div className="text-xs text-muted-foreground flex items-center gap-2 tabular-nums">
            <Clock className="h-3.5 w-3.5" />
            Oxirgi yangilanish: {data?.serverTime ? new Date(data.serverTime).toLocaleTimeString("uz-UZ") : "—"}
          </div>
        </div>

        {/* WORKER SELECTOR STRIP — HAR BIR ISHCHI ALOHIDA BO'LIM */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              Ishchilar bo'limlari ({workers.length} ta qurilma/xodim)
            </h2>
            <Link to="/tarmoq" className="text-xs text-primary hover:underline flex items-center gap-1">
              Ratsiya kanali va xodimlar <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>

          {duplicateWorkerNames.size > 0 && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Diqqat: Bir nechta qurilma bir xil ism bilan ulangan — chalkashmasligi uchun har bir qurilma oxirida{" "}
              <code className="font-mono text-amber-300">#id</code> ko'rsatildi. Har bir xodim telefondagi{" "}
              <strong>Tarmoq → Mening ismim</strong> bo'limida o'z ismini yozib saqlasa nomi darhol yangilanadi.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* ALL WORKERS CARD */}
            <button
              type="button"
              onClick={() => setSelectedWorkerId("all")}
              className={cn(
                "text-left rounded-xl border p-4 transition-transform duration-150 ease-out active:scale-[0.98]",
                selectedWorkerId === "all"
                  ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                  : "bg-card hover:border-border/80 hover:bg-accent/40"
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-primary flex items-center gap-1.5">
                  <Crown className="h-3.5 w-3.5" /> Barcha ishchilar
                </span>
                <Badge variant="secondary" className="tabular-nums text-[10px]">{workers.length} ta</Badge>
              </div>
              <div className="mt-2 text-lg font-bold tabular-nums">
                {fmtMoney(workers.reduce((s, w) => s + w.totalSales, 0))}
              </div>
              <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                {workers.reduce((s, w) => s + w.salesCount, 0)} ta chek · {workers.reduce((s, w) => s + w.customersVisited, 0)} ta tashrif
              </div>
            </button>

            {workers.map((w) => {
              const online = isOnlineRecently(w.lastSeenAt);
              const selected = selectedWorkerId === w.workerId;
              return (
                <button
                  key={w.workerId}
                  type="button"
                  onClick={() => setSelectedWorkerId(w.workerId)}
                  className={cn(
                    "text-left rounded-xl border p-4 transition-transform duration-150 ease-out active:scale-[0.98]",
                    selected
                      ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                      : "bg-card hover:border-border/80 hover:bg-accent/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={cn(
                          "h-2.5 w-2.5 rounded-full shrink-0",
                          online ? "bg-emerald-400" : "bg-zinc-500"
                        )}
                      />
                      <span className="truncate font-semibold text-sm">{formatWorkerTag(w.workerId, w.workerName)}</span>
                    </div>
                    <Badge variant="outline" className="text-[10px] shrink-0 font-mono">
                      {w.branchLabel || "Asosiy"} · #{w.workerId === "local-owner" ? "eski" : w.workerId.slice(-4)}
                    </Badge>
                  </div>
                  <div className="mt-2 text-lg font-bold tabular-nums">{fmtMoney(w.totalSales)}</div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                    <span>{w.salesCount} chek · {w.customersVisited} mijoz</span>
                    <span>{timeAgoLabel(w.lastSeenAt)}</span>
                  </div>
                  {w.pendingCount > 0 && (
                    <div className="mt-1.5 text-[10px] text-amber-400 font-medium">
                      Telefonda yuborilmagan: {w.pendingCount} ta
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* SCOPED KPI ROW */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <StatCard
            label={selectedWorker ? `${selectedWorker.workerName}: Savdo` : "Umumiy savdo"}
            value={fmtMoney(totals.rev)}
            hint={`${totals.count} ta sotuv`}
          />
          <StatCard label="Naqd tushum" value={fmtMoney(totals.cash)} hint="Kassa naqd" accent="success" />
          <StatCard label="Click / Karta" value={fmtMoney(totals.click)} hint="Karta orqali" accent="cyan" />
          <StatCard label="Yangi qarz (Nasiya)" value={fmtMoney(totals.debt)} hint="To'lanmagan qism" accent="destructive" />
          <StatCard
            label="Kirilgan mijozlar"
            value={fmtNum(totals.visitedCustomers)}
            hint={selectedWorker ? `APK v${selectedWorker.appVersion || "3.0"}` : "Jami tashriflar"}
            accent="warning"
          />
        </div>

        {/* SUB-TABS FOR SELECTED WORKER OR ALL */}
        <div className="flex flex-wrap items-center gap-2 border-b pb-2">
          <Button
            size="sm"
            variant={activeTab === "visits" ? "default" : "ghost"}
            onClick={() => setActiveTab("visits")}
            className="gap-1.5"
          >
            <CheckCircle2 className="h-4 w-4" />
            Kimlarga kirdi & Cheklar ({sales.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "grid" ? "default" : "ghost"}
            onClick={() => setActiveTab("grid")}
            className="gap-1.5"
          >
            <ShoppingBag className="h-4 w-4" />
            Mahsulotlar & Jadval ({matrixData.orderedProducts.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "charts" ? "default" : "ghost"}
            onClick={() => setActiveTab("charts")}
            className="gap-1.5"
          >
            <BarChart3 className="h-4 w-4" />
            Grafiklar & Taqqoslash
          </Button>
          {features.bossInkassoTab && (
            <Button
              size="sm"
              variant={activeTab === "inkasso" ? "default" : "ghost"}
              onClick={() => setActiveTab("inkasso")}
              className="gap-1.5"
            >
              <Wallet className="h-4 w-4 text-emerald-400" />
              Inkasso ({handovers.length})
            </Button>
          )}
          <Button
            size="sm"
            variant={activeTab === "radar" ? "default" : "ghost"}
            onClick={() => setActiveTab("radar")}
            className="gap-1.5"
          >
            <ShieldAlert className={cn("h-4 w-4", radarAlerts.length > 0 ? "text-rose-500" : "text-muted-foreground")} />
            Nazorat Radari ({radarAlerts.length})
          </Button>
        </div>

        {features.bossInkassoTab && activeTab === "inkasso" ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {workers.map((w) => {
                const matchWorker = (wId?: string | null, wName?: string | null) => {
                  if (wId && wId !== "local-owner") return wId === w.workerId;
                  return wId === w.workerId || (!wId && wName === w.workerName);
                };
                const handed = handovers
                  .filter((h) => matchWorker(h.worker_id, h.worker_name))
                  .reduce((s, h) => s + Number(h.amount || 0), 0);
                const wExpenses = dayExpenses.filter((e) => matchWorker(e.worker_id, e.worker_name));
                const companyExp = wExpenses
                  .filter((e) => e.scope === "company")
                  .reduce((s, e) => s + Number(e.amount || 0), 0);
                const personalExp = wExpenses
                  .filter((e) => e.scope === "personal")
                  .reduce((s, e) => s + Number(e.amount || 0), 0);
                const cashRefunds = dayReturns
                  .filter(
                    (r) => r.refund_method === "cash_refund" && matchWorker(r.worker_id, r.worker_name)
                  )
                  .reduce((s, r) => s + Number(r.total_return || 0), 0);
                const netCashOnHand = w.cashPaid - companyExp - personalExp - cashRefunds - handed;
                return (
                  <div key={w.workerId} className="rounded-xl border bg-card p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{w.workerName}</span>
                      <Badge variant="outline">{w.branchLabel || "Asosiy"}</Badge>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Naqd savdo (tanlangan davr):</span>
                      <span className="font-mono text-foreground">{fmtMoney(w.cashPaid)}</span>
                    </div>
                    {companyExp > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>🏢 Ishxona rasxodi (Budjet):</span>
                        <span className="font-mono text-amber-400">-{fmtMoney(companyExp)}</span>
                      </div>
                    )}
                    {personalExp > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>👤 O'zim uchun (Shaxsiy):</span>
                        <span className="font-mono text-sky-400">-{fmtMoney(personalExp)}</span>
                      </div>
                    )}
                    {cashRefunds > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>↩️ Naqd vozvrat:</span>
                        <span className="font-mono text-rose-400">-{fmtMoney(cashRefunds)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-muted-foreground">
                      <span>Topshirgan puli (jami):</span>
                      <span className="font-mono text-emerald-400">-{fmtMoney(handed)}</span>
                    </div>
                    <div className="flex justify-between font-bold pt-1 border-t">
                      <span>Qo'lda qolgan tayyor pul:</span>
                      <span className={cn("font-mono", netCashOnHand > 0 ? "text-amber-400" : "text-emerald-400")}>
                        {fmtMoney(netCashOnHand)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {(dayExpenses.length > 0 || dayReturns.length > 0) && (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border bg-card p-3.5 space-y-2">
                  <div className="text-xs font-semibold flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Receipt className="h-3.5 w-3.5 text-amber-400" />
                      Rasxodlar (Ishxona vs Shaxsiy)
                    </span>
                    <span className="font-mono text-muted-foreground">{dayExpenses.length} ta</span>
                  </div>
                  {dayExpenses.length === 0 ? (
                    <div className="text-[11px] text-muted-foreground py-2">Rasxod yo'q</div>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto text-xs">
                      {dayExpenses.map((e) => (
                        <div key={e.id} className="flex items-center justify-between gap-2 border-b border-border/40 pb-1">
                          <div className="min-w-0">
                            <span className="inline-flex items-center gap-1 font-medium">
                              {e.scope === "company" ? (
                                <Building2 className="h-3 w-3 text-amber-400 shrink-0" />
                              ) : (
                                <User className="h-3 w-3 text-sky-400 shrink-0" />
                              )}
                              {e.category}
                            </span>
                            <span className="text-[10px] text-muted-foreground ml-1.5">· {e.worker_name}</span>
                          </div>
                          <span className={cn("font-mono font-semibold shrink-0", e.scope === "company" ? "text-amber-400" : "text-sky-400")}>
                            -{fmtMoney(e.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border bg-card p-3.5 space-y-2">
                  <div className="text-xs font-semibold flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <RotateCcw className="h-3.5 w-3.5 text-rose-400" />
                      Vozvratlar (Qaytarilgan tovarlar)
                    </span>
                    <span className="font-mono text-muted-foreground">{dayReturns.length} ta</span>
                  </div>
                  {dayReturns.length === 0 ? (
                    <div className="text-[11px] text-muted-foreground py-2">Vozvrat yo'q</div>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto text-xs">
                      {dayReturns.map((r) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 border-b border-border/40 pb-1">
                          <div className="min-w-0">
                            <div className="font-medium truncate">{r.customer_name}</div>
                            <div className="text-[10px] text-muted-foreground">
                              {r.items.length} xil · {r.refund_method === "debt_reduce" ? "Qarzdan ayrildi" : "Naqd qaytarildi"}
                            </div>
                          </div>
                          <span className="font-mono font-semibold text-rose-400 shrink-0">
                            {fmtMoney(r.total_return)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="text-sm font-semibold flex items-center gap-2">
                <Wallet className="h-4 w-4 text-emerald-400" />
                Sotuvchidan naqd pul qabul qilish (Inkasso)
              </div>
              <div className="grid gap-2.5 sm:grid-cols-4">
                <Select
                  value={handoverWorkerId || workers[0]?.workerId || ""}
                  onValueChange={setHandoverWorkerId}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Ishchini tanlang" />
                  </SelectTrigger>
                  <SelectContent>
                    {workers.map((w) => (
                      <SelectItem key={w.workerId} value={w.workerId}>
                        {w.workerName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <MoneyInput
                  showWords
                  placeholder="Topshirilgan summa (so'm)"
                  value={handoverAmount}
                  onValueChange={setHandoverAmount}
                  className="h-9 text-xs"
                />
                <Input
                  placeholder="Izoh (ixtiyoriy)"
                  value={handoverNote}
                  onChange={(e) => setHandoverNote(e.target.value)}
                  className="h-9 text-xs"
                />
                <Button
                  size="sm"
                  className="h-9"
                  disabled={handoverBusy}
                  onClick={async () => {
                    const targetW =
                      workers.find((w) => w.workerId === (handoverWorkerId || workers[0]?.workerId)) ??
                      workers[0];
                    const amt = Number(handoverAmount);
                    if (!targetW) {
                      toast.error("Ishchi topilmadi");
                      return;
                    }
                    if (!(amt > 0)) {
                      toast.error("Summani kiriting");
                      return;
                    }
                    setHandoverBusy(true);
                    try {
                      await createLocalCashHandover({
                        worker_id: targetW.workerId,
                        worker_name: targetW.workerName,
                        amount: amt,
                        handover_type: "cash",
                        note: handoverNote || null,
                      });
                      setHandoverAmount("");
                      setHandoverNote("");
                      await refetchHandovers();
                      toast.success(`${targetW.workerName} dan ${fmtMoney(amt)} qabul qilindi`);
                    } catch (err) {
                      toast.error((err as Error).message);
                    } finally {
                      setHandoverBusy(false);
                    }
                  }}
                >
                  Tasdiqlash
                </Button>
              </div>
            </div>

            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="border-b px-4 py-3 text-sm font-semibold">Topshirilgan pullar tarixi ({handovers.length})</div>
              {handovers.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">Hali inkasso qaydnomalari yo'q</div>
              ) : (
                <div className="divide-y">
                  {handovers.map((h) => (
                    <div key={h.id} className="p-3 sm:px-4 flex items-center justify-between gap-2 text-xs">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{h.worker_name}</span>
                          <span className="text-muted-foreground">{fmtDate(h.created_at)}</span>
                        </div>
                        {h.note && <div className="text-muted-foreground">{h.note}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-emerald-400">+{fmtMoney(h.amount)}</span>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-400"
                          onClick={() => void deleteLocalCashHandover(h.id).then(() => refetchHandovers())}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : isLoading ? (
          <div className="rounded-xl border bg-card p-10 text-center text-sm text-muted-foreground">
            Tarmoq ma'lumotlari yuklanmoqda...
          </div>
        ) : activeTab === "visits" ? (
          <div className="space-y-4">
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="border-b px-4 py-3 flex items-center justify-between">
                <div className="text-sm font-semibold">
                  {selectedWorker ? `${selectedWorker.workerName} kirgan mijozlar` : "Barcha ishchilar cheklari"}
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">{sales.length} ta yozuv</span>
              </div>
              {sales.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  Tanlangan sana va ishchi bo'yicha sotuvlar topilmadi.
                </div>
              ) : (
                <div className="divide-y">
                  {sales.map((s) => (
                    <div key={s.id} className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-muted/30">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="text-[11px] font-medium">
                            {formatWorkerTag(s.worker_id, s.worker_name || s.cashier_name || "Ishchi")}
                          </Badge>
                          <span className="font-semibold text-sm">{s.customer_name || "Mijoz"}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {new Date(s.created_at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {(s.items ?? [])
                            .map((it) => `${it.product_name} × ${it.quantity} (${fmtMoney(it.sell_price)})`)
                            .join(" · ")}
                        </div>
                      </div>
                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 tabular-nums">
                        <div className="font-bold text-sm">{fmtMoney(s.total_sale)}</div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          {s.cash_paid > 0 && <span className="text-emerald-400">Naqd: {fmtMoney(s.cash_paid)}</span>}
                          {s.click_paid > 0 && <span className="text-sky-400">Click: {fmtMoney(s.click_paid)}</span>}
                          {s.remaining_debt > 0 && <span className="text-rose-400 font-semibold">Qarz: {fmtMoney(s.remaining_debt)}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {payments.filter((p) => !p.sale_id).length > 0 && (
              <div className="rounded-xl border bg-card overflow-hidden">
                <div className="border-b px-4 py-3 text-sm font-semibold">
                  Eski qarz to'lovlari ({payments.filter((p) => !p.sale_id).length})
                </div>
                <div className="divide-y">
                  {payments
                    .filter((p) => !p.sale_id)
                    .map((p) => (
                      <div key={p.id} className="p-3 sm:px-4 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">{p.worker_name || "Ishchi"}</Badge>
                          <span className="font-medium text-sm">{p.customer_name || "Mijoz"}</span>
                          <span className="text-muted-foreground">{p.method === "click" ? "Click" : "Naqd"}</span>
                        </div>
                        <span className="font-bold text-emerald-400 tabular-nums">+{fmtMoney(p.amount)}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === "grid" ? (
          <div className="space-y-4">
            <div className="rounded-xl border bg-card overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-muted/60 border-b">
                    <th className="p-2.5 text-center border-r font-semibold">#</th>
                    <th className="p-2.5 text-left border-r font-semibold min-w-[140px]">Mijoz</th>
                    {selectedWorkerId === "all" && (
                      <th className="p-2.5 text-left border-r font-semibold">Ishchi</th>
                    )}
                    {matrixData.orderedProducts.map((p) => (
                      <th key={p.name} className="p-2 text-center border-r font-semibold whitespace-nowrap">
                        {p.name}
                      </th>
                    ))}
                    <th className="p-2.5 text-right border-r font-semibold">SUMMA</th>
                    <th className="p-2.5 text-right border-r font-semibold">NAQD</th>
                    <th className="p-2.5 text-right border-r font-semibold">CLICK</th>
                    <th className="p-2.5 text-right font-semibold">QARZ</th>
                  </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                  {matrixData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6 + matrixData.orderedProducts.length} className="p-8 text-center text-muted-foreground">
                        Jadval bo'sh
                      </td>
                    </tr>
                  ) : (
                    matrixData.rows.map((r, i) => (
                      <tr key={r.customerId} className="hover:bg-muted/30">
                        <td className="p-2 text-center border-r text-muted-foreground">{i + 1}</td>
                        <td className="p-2 border-r font-medium">{r.customerName}</td>
                        {selectedWorkerId === "all" && (
                          <td className="p-2 border-r text-muted-foreground">{r.workersLabel || "—"}</td>
                        )}
                        {matrixData.orderedProducts.map((p) => (
                          <td key={p.name} className="p-2 text-center border-r font-semibold">
                            {r.qtyMap.get(p.name) || ""}
                          </td>
                        ))}
                        <td className="p-2 text-right border-r font-semibold">{fmtMoney(r.summa)}</td>
                        <td className="p-2 text-right border-r text-emerald-400">{fmtMoney(r.naqd)}</td>
                        <td className="p-2 text-right border-r text-sky-400">{fmtMoney(r.click)}</td>
                        <td className="p-2 text-right text-rose-400 font-semibold">{fmtMoney(r.qarz)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : activeTab === "charts" ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" /> Ishchilar bo'yicha sotuv (Naqd / Click / Qarz)
                </h3>
              </div>
              <div className="h-72 w-full">
                {workerChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    Grafik uchun sotuv ma'lumoti yo'q
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={workerChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                      <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                      <Tooltip
                        formatter={(val: number) => fmtMoney(val)}
                        contentStyle={{ backgroundColor: "var(--popover)", borderColor: "var(--border)", color: "var(--popover-foreground)", borderRadius: "0.625rem", fontSize: 12 }}
                      />
                      <Bar dataKey="Naqd" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="Click" stackId="a" fill="#38bdf8" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="Qarz" stackId="a" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="rounded-xl border bg-card p-4 space-y-3">
              <h3 className="text-sm font-semibold">Soatlik tushum dinamikasi</h3>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={(data?.hourlyChart ?? []).slice(6, 23)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="hour" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
                    <YAxis tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
                    <Tooltip
                      formatter={(val: number) => fmtMoney(val)}
                      contentStyle={{ backgroundColor: "var(--popover)", borderColor: "var(--border)", color: "var(--popover-foreground)", borderRadius: "0.625rem", fontSize: 12 }}
                    />
                    <Area type="monotone" dataKey="total" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl border bg-card p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-rose-500" />
                  Boshliq Nazorat Radari (Anomaliyalar va Bekor qilishlar)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Bekor qilingan sotuvlar, chegirma / narx tushishi, kassa farqlari va mijoz bekor qilgan Telegram zakazlar bir joyda.
                </p>
              </div>
              <Badge variant={radarAlerts.length > 0 ? "destructive" : "secondary"}>
                {radarAlerts.length} ta signal
              </Badge>
            </div>

            {radarAlerts.length === 0 ? (
              <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
                Tanlangan kunda shubhali hodisa, kassa farqi yoki bekor qilingan sotuv topilmadi.
              </div>
            ) : (
              <div className="space-y-2">
                {radarAlerts.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      "rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-card",
                      item.severity === "danger"
                        ? "border-rose-500/40 bg-rose-500/5"
                        : item.severity === "warning"
                          ? "border-amber-500/40 bg-amber-500/5"
                          : "border-sky-500/40 bg-sky-500/5"
                    )}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px]",
                            item.severity === "danger"
                              ? "border-rose-500/50 text-rose-500"
                              : item.severity === "warning"
                                ? "border-amber-500/50 text-amber-500"
                                : "border-sky-500/50 text-sky-500"
                          )}
                        >
                          {item.severity === "danger" ? <AlertTriangle className="h-3 w-3 mr-1" /> : null}
                          {item.kindLabel}
                        </Badge>
                        <span className="font-semibold text-sm truncate">{item.title}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">{item.detail}</div>
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground shrink-0">
                      {fmtDate(item.time)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOSS TELEGRAM REPORTING DIALOG */}
      <Dialog open={tgBossOpen} onOpenChange={setTgBossOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-sky-400" />
              Boshliq Telegram Nazorati (24/7 Hisobot)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Botingizga <code className="text-sky-300">/boshliq</code> yozing yoki kechki avtomatik hisobot sozlang.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs">Boshliq Telegram Chat ID (vergul bilan bir nechta mumkin)</Label>
              <Input
                value={tgSettings.bossChatIds ?? ""}
                onChange={(e) => {
                  const next = saveTelegramSettings({ bossChatIds: e.target.value });
                  setTgSettings(next);
                }}
                placeholder="Masalan: 123456789"
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                ID ingizni bilmasangiz, botingizga <code className="text-sky-300">/boshliq</code> deb yozing — bot sizga ID raqamingizni ko'rsatadi.
              </p>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-2.5">
              <div>
                <div className="font-medium">Har kech avtomatik kunlik hisobot</div>
                <div className="text-[11px] text-muted-foreground">Soat {tgSettings.bossEveningHour ?? 21}:00 dan keyin yuboriladi</div>
              </div>
              <Switch
                checked={Boolean(tgSettings.bossAutoEveningReport)}
                onCheckedChange={(v) => setTgSettings(saveTelegramSettings({ bossAutoEveningReport: v }))}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-2.5">
              <div>
                <div className="font-medium">Anomaliya signallari</div>
                <div className="text-[11px] text-muted-foreground">Tannarxdan arzon sotuv, chek bekor qilish, yangi Telegram zakaz</div>
              </div>
              <Switch
                checked={tgSettings.bossAnomalyAlerts !== false}
                onCheckedChange={(v) => setTgSettings(saveTelegramSettings({ bossAnomalyAlerts: v }))}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => setTgBossOpen(false)}>
                Yopish
              </Button>
              <Button
                size="sm"
                disabled={sendingBossReport}
                className="gap-1.5"
                onClick={async () => {
                  setSendingBossReport(true);
                  try {
                    const res = await sendBossTelegramSummary();
                    if (res.ok) toast.success(`Boshliq hisoboti ${res.sentTo} ta chatga yuborildi!`);
                    else toast.error(res.error || "Yuborib bo'lmadi");
                  } finally {
                    setSendingBossReport(false);
                  }
                }}
              >
                <Send className="h-3.5 w-3.5" />
                {sendingBossReport ? "Yuborilmoqda..." : "Hozir hisobot yuborish"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* GLAVNI ADMIN MASTER MODAL (ALL STORES + PASSWORDS + AUTH LOGS) */}
      <Dialog open={adminOpen} onOpenChange={setAdminOpen}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-amber-400" />
              Glavni Admin — Barcha Kanallar va Kiritilgan Parollar
            </DialogTitle>
            <DialogDescription>
              Faqat sizning maxfiy Bosh Admin kalitingiz orqali barcha yaratilgan do'konlar, parollar va kim nima parol kiritgani ko'rinadi.
            </DialogDescription>
          </DialogHeader>

          {!adminData?.ok ? (
            <form
              className="space-y-3 pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submitMasterAdminAuth(adminNeedsSetup ? "setup" : "inspect");
              }}
            >
              {adminNeedsSetup && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                  Birinchi marta kiryapsiz: o'zingiz uchun shaxsiy <strong>Glavni Admin kalitini</strong> (kamida 4 belgi) yarating. Bundan keyin barcha do'kon va parollarni faqat shu kalit bilan ochasiz.
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  type="password"
                  value={masterPassInput}
                  onChange={(e) => setMasterPassInput(e.target.value)}
                  placeholder={adminNeedsSetup ? "Yangi Glavni Admin kaliti (4+ belgi)" : "Glavni Admin kalitingizni kiriting"}
                />
                <Button type="submit" disabled={adminBusy} className="gap-1.5 shrink-0">
                  {adminBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                  {adminNeedsSetup ? "Kalitni O'rnatish va Ochish" : "Ko'rish"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-4 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant={adminTab === "stores" ? "default" : "outline"}
                    onClick={() => setAdminTab("stores")}
                  >
                    Barcha Do'konlar ({adminData.networks?.length ?? 0})
                  </Button>
                  <Button
                    size="sm"
                    variant={adminTab === "logs" ? "default" : "outline"}
                    onClick={() => setAdminTab("logs")}
                  >
                    Kirishlar & Parollar ({adminData.authLogs?.length ?? 0})
                  </Button>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void submitMasterAdminAuth("inspect")} disabled={adminBusy}>
                  <RefreshCw className={cn("h-3.5 w-3.5 mr-1", adminBusy && "animate-spin")} /> Yangilash
                </Button>
              </div>

              {adminTab === "stores" ? (
                <div className="space-y-2">
                  {(adminData.networks ?? []).map((net) => (
                    <div key={net.code} className="rounded-xl border bg-muted/20 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-sm text-sky-300">{net.code}</span>
                          <span className="font-medium">{net.title}</span>
                          {net.owner_name && (
                            <Badge variant="outline" className="text-[10px]">
                              Egasi: {net.owner_name}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30 font-mono">
                            Parol: {net.display_pin || (net.has_password ? "(eski shifrlangan)" : "Parolsiz")}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>{net.workers_count} xodim · {net.sales_count} sotuv · {fmtDate(net.updated_at)}</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px]"
                            onClick={() => {
                              setResetPinTarget(resetPinTarget === net.code ? null : net.code);
                              setResetPinValue("");
                            }}
                          >
                            Parolni almashtirish
                          </Button>
                          {net.code !== "savdopro-2026" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-[11px] text-rose-400 hover:bg-rose-500/10"
                              onClick={() => void submitMasterAdminAuth("delete_store", net.code)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                      {resetPinTarget === net.code && (
                        <div className="flex gap-2 pt-1">
                          <Input
                            value={resetPinValue}
                            onChange={(e) => setResetPinValue(e.target.value)}
                            placeholder="Yangi parol (4+ belgi)"
                            className="h-8 text-xs font-mono"
                          />
                          <Button
                            size="sm"
                            className="h-8 text-xs"
                            disabled={adminBusy || resetPinValue.trim().length < 4}
                            onClick={() => void submitMasterAdminAuth("reset_store_pin", net.code, resetPinValue)}
                          >
                            Saqlash
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border divide-y max-h-96 overflow-y-auto text-xs">
                  {(adminData.authLogs ?? []).length === 0 ? (
                    <div className="p-6 text-center text-muted-foreground">Hali kirish qaydlari yo'q</div>
                  ) : (
                    (adminData.authLogs ?? []).map((log) => (
                      <div key={log.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-sky-300">{log.network_code}</span>
                          <Badge
                            variant="outline"
                            className={
                              log.status.includes("wrong")
                                ? "border-rose-500/40 text-rose-300 text-[10px]"
                                : "border-emerald-500/40 text-emerald-300 text-[10px]"
                            }
                          >
                            {log.status}
                          </Badge>
                          <span className="font-medium">{log.actor_name || "Noma'lum"}</span>
                          {log.entered_pin && (
                            <code className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-300">
                              {log.entered_pin}
                            </code>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground tabular-nums">{fmtDate(log.created_at)}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
