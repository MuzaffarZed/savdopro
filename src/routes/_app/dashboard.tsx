import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  ArrowRight,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
  Star,
  Flame,
  BarChart3,
  Clock,
  ShieldCheck,
  Download,
  Bot,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { OfflineAiDialog } from "@/components/ai/OfflineAiDialog";
import { analyzeLocalBusinessOffline } from "@/lib/offline-ai";
import { useFeatureFlags } from "@/lib/feature-settings";
import { StatCard } from "@/components/layout/StatCard";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { dayBoundsMs, roundQty } from "@/lib/accounting";
import { fmtDate, fmtMoney, fmtNum, localDateISO } from "@/lib/format";
import { useBusinessDayRollover } from "@/lib/use-business-day";
import {
  compareProductsOrder,
  exportFullBackup,
  getLocalDBStats,
  getPOSCatalog,
  listLocalBranches,
  listLocalCustomers,
  listLocalExpenses,
  listLocalPayments,
  listLocalProducts,
  listLocalReturns,
  listLocalSales,
  listLocalTelegramOrders,
} from "@/lib/local-db";
import { saveExportBlob } from "@/lib/native-bridge";
import { toast } from "sonner";
import { useActiveShift } from "@/lib/use-active-shift";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/dashboard")({
  component: DashboardPage,
});

function DashboardPage() {
  const features = useFeatureFlags();
  const [prodTab, setProdTab] = useState<"sold" | "pinned" | "chart">("sold");
  const [aiOpen, setAiOpen] = useState(false);
  const [aiDefaultTab, setAiDefaultTab] = useState<"command" | "forecast" | "risk" | "qa">("forecast");

  const today = useBusinessDayRollover();
  const yesterday = localDateISO(today, -1);
  const [todayFrom, todayTo] = useMemo(() => dayBoundsMs(today), [today]);
  const [yestFrom, yestTo] = useMemo(() => dayBoundsMs(yesterday), [yesterday]);

  const { data: activeShift } = useActiveShift();

  const { data: todaySales = [] } = useQuery({
    queryKey: ["dash-sales-today", today],
    queryFn: () => listLocalSales({ fromTs: todayFrom, toTs: todayTo }),
  });

  const { data: yestSales = [] } = useQuery({
    queryKey: ["dash-sales-yest", yesterday],
    queryFn: () => listLocalSales({ fromTs: yestFrom, toTs: yestTo }),
  });

  const { data: todayPayments = [] } = useQuery({
    queryKey: ["dash-payments-today", today],
    queryFn: () => listLocalPayments({ fromTs: todayFrom, toTs: todayTo }),
  });

  const { data: todayExpenses = [] } = useQuery({
    queryKey: ["dash-expenses-today", today],
    queryFn: () => listLocalExpenses({ fromTs: todayFrom, toTs: todayTo }),
  });

  const { data: todayReturns = [] } = useQuery({
    queryKey: ["dash-returns-today", today],
    queryFn: () => listLocalReturns({ fromTs: todayFrom, toTs: todayTo }),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const { data: branches = [] } = useQuery({
    queryKey: ["branches"],
    queryFn: listLocalBranches,
  });

  const { data: catalog = [] } = useQuery({
    queryKey: ["pos-catalog"],
    queryFn: () => getPOSCatalog(),
  });

  const { data: dbStats, refetch: refetchStats } = useQuery({
    queryKey: ["local-db-stats"],
    queryFn: getLocalDBStats,
  });

  const { data: allProducts = [] } = useQuery({
    queryKey: ["products"],
    queryFn: listLocalProducts,
    enabled: features.offlineAiAssistant,
  });

  const { data: allTgOrders = [] } = useQuery({
    queryKey: ["telegram-orders"],
    queryFn: () => listLocalTelegramOrders(),
    enabled: features.offlineAiAssistant,
  });

  const { data: sevenDaySales = [] } = useQuery({
    queryKey: ["dash-sales-7d", today],
    queryFn: () => listLocalSales({ fromTs: Date.now() - 7 * 86_400_000, includeRolledBack: false }),
    enabled: features.offlineAiAssistant,
  });

  const aiBrief = useMemo(() => {
    if (!features.offlineAiAssistant) return null;
    return analyzeLocalBusinessOffline({
      products: allProducts,
      customers,
      sales: sevenDaySales,
      payments: todayPayments,
      expenses: todayExpenses,
      returns: todayReturns,
      telegramOrders: allTgOrders,
    });
  }, [features.offlineAiAssistant, allProducts, customers, sevenDaySales, todayPayments, todayExpenses, todayReturns, allTgOrders]);

  const [backingUp, setBackingUp] = useState(false);
  const needsBackupReminder = useMemo(() => {
    if (!dbStats || dbStats.salesCount < 3) return false;
    if (!dbStats.lastBackupAt) return true;
    return Date.now() - new Date(dbStats.lastBackupAt).getTime() > 3 * 86400_000;
  }, [dbStats]);

  const handleQuickBackup = async () => {
    setBackingUp(true);
    try {
      const bundle = await exportFullBackup();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" });
      await saveExportBlob(blob, `SavdoPro_Zaxira_${localDateISO()}.json`, "application/json");
      await refetchStats();
      toast.success("Zaxira saqlandi!");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBackingUp(false);
    }
  };

  const kpi = useMemo(() => {
    const rev = todaySales.reduce((s, x) => s + Number(x.total_sale || 0), 0);
    const grossProfit = todaySales.reduce((s, x) => s + Number(x.profit || 0), 0);
    const companyExp = todayExpenses
      .filter((e) => e.scope === "company")
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const personalExp = todayExpenses
      .filter((e) => e.scope === "personal")
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalReturns = todayReturns.reduce((s, r) => s + Number(r.total_return || 0), 0);
    const cashRefunds = todayReturns
      .filter((r) => r.refund_method === "cash_refund")
      .reduce((s, r) => s + Number(r.total_return || 0), 0);

    const netRev = rev - totalReturns;
    const profit = grossProfit - companyExp;
    const yRev = yestSales.reduce((s, x) => s + Number(x.total_sale || 0), 0);

    let cash = 0;
    let click = 0;
    for (const p of todayPayments) {
      if (p.method === "click") click += Number(p.amount || 0);
      else cash += Number(p.amount || 0);
    }
    const netCashReady = cash - companyExp - personalExp - cashRefunds;

    const totalDebt = customers
      .filter((c) => c.balance > 0)
      .reduce((s, c) => s + Number(c.balance || 0), 0);
    const debtorCount = customers.filter((c) => c.balance > 0).length;
    const dueTodayCount = customers.filter(
      (c) => Number(c.balance) > 0 && c.debt_promise_date && c.debt_promise_date <= today
    ).length;

    const deltaPct = yRev > 0 ? Math.round(((netRev - yRev) / yRev) * 100) : null;

    return {
      rev: netRev,
      grossRev: rev,
      profit,
      companyExp,
      totalReturns,
      count: todaySales.length,
      cash,
      netCashReady,
      click,
      totalDebt,
      debtorCount,
      dueTodayCount,
      deltaPct,
    };
  }, [todaySales, yestSales, todayPayments, todayExpenses, todayReturns, customers, today]);

  const hourlyChart = useMemo(() => {
    const order = Array.from({ length: 24 }, (_, idx) => (idx + 2) % 24); // Business day 02:00 -> 01:00
    const bucketMap = new Map<number, { hour: string; total: number }>();
    for (const h of order) {
      bucketMap.set(h, { hour: `${String(h).padStart(2, "0")}:00`, total: 0 });
    }
    for (const s of todaySales) {
      const hr = new Date(s.created_at).getHours();
      const b = bucketMap.get(hr);
      if (b) b.total += Number(s.total_sale || 0);
    }
    const ordered = order.map((h) => bucketMap.get(h)!);
    const activeHours = ordered.filter((b, idx) => b.total > 0 || (idx >= 6 && idx <= 19));
    return activeHours.length > 0 ? activeHours : ordered.slice(6, 19);
  }, [todaySales]);

  // Sold products today + global sold/pinned/chart views
  const todayProductBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { product_id: string; name: string; qty: number; total: number; unit: string }
    >();
    for (const s of todaySales) {
      for (const it of s.items ?? []) {
        const cur = map.get(it.product_id) ?? {
          product_id: it.product_id,
          name: it.product_name,
          qty: 0,
          total: 0,
          unit: it.unit || "dona",
        };
        cur.qty = roundQty(cur.qty + Number(it.quantity || 0));
        cur.total += Number(it.total_price || 0);
        map.set(it.product_id, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [todaySales]);

  const displayedProducts = useMemo(() => {
    if (prodTab === "pinned") {
      return catalog.filter((c) => c.pinned).sort(compareProductsOrder);
    }
    if (prodTab === "chart") {
      return catalog.filter((c) => c.in_chart).sort(compareProductsOrder);
    }
    return [];
  }, [catalog, prodTab]);

  const branchBreakdown = useMemo(() => {
    return branches.map((b) => {
      const bSales = todaySales.filter((s) => s.branch_id === b.id);
      const rev = bSales.reduce((sum, s) => sum + Number(s.total_sale || 0), 0);
      const prof = bSales.reduce((sum, s) => sum + Number(s.profit || 0), 0);
      return { id: b.id, name: b.name, count: bSales.length, rev, prof };
    });
  }, [branches, todaySales]);

  return (
    <div className="space-y-4 pb-8 min-w-0">
      <PageHeader
        title="Boshqaruv paneli"
        description={`Bugun: ${today} · Oflayn va Onlayn mustaqil rejim`}
        action={
          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={cn(
                "text-xs",
                activeShift
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-border text-muted-foreground"
              )}
            >
              <Clock className="h-3 w-3 mr-1" />
              {activeShift ? "Smena ochiq" : "Mustaqil kassa"}
            </Badge>
            {features.offlineAiAssistant && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAiDefaultTab("forecast");
                  setAiOpen(true);
                }}
                className="gap-1.5 border-primary/40 text-primary"
              >
                <Bot className="h-3.5 w-3.5" />
                Oflayn AI
              </Button>
            )}
            <Button size="sm" asChild>
              <Link to="/pos">
                <ShoppingCart className="h-3.5 w-3.5 mr-1.5" />
                Tez Kassa
              </Link>
            </Button>
          </div>
        }
      />

      {needsBackupReminder && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0" />
            <span className="text-amber-200">
              Ma'lumotlaringiz faqat telefonda saqlanmoqda — ehtiyot shart uchun zaxira nusxa (JSON) olib Telegramga tashlab qo'ying.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={backingUp}
            onClick={() => void handleQuickBackup()}
            className="h-8 text-xs gap-1.5 border-amber-500/50 text-amber-300 hover:bg-amber-500/20 shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            {backingUp ? "Saqlanmoqda..." : "Hozir zaxira olish"}
          </Button>
        </div>
      )}

      {/* Top KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Bugungi tushum"
          value={fmtMoney(kpi.rev)}
          hint={`${kpi.count} ta sotuv${kpi.totalReturns > 0 ? ` · vozvrat -${fmtMoney(kpi.totalReturns)}` : ""}${kpi.deltaPct !== null ? ` · kecha: ${kpi.deltaPct >= 0 ? "+" : ""}${kpi.deltaPct}%` : ""}`}
          icon={<TrendingUp className="h-4 w-4" />}
          accent="primary"
        />
        <StatCard
          label="Bugungi sof foyda"
          value={fmtMoney(kpi.profit)}
          hint={kpi.companyExp > 0 ? `Ishxona rasxodi -${fmtMoney(kpi.companyExp)} ayrilgan` : "Sotuv - tannarx"}
          icon={<Wallet className="h-4 w-4" />}
          accent="success"
        />
        <StatCard
          label="Kassa tushumi (Naqd + Click)"
          value={fmtMoney(kpi.netCashReady + kpi.click)}
          hint={`Tayyor naqd: ${fmtMoney(kpi.netCashReady)} · Click: ${fmtMoney(kpi.click)}`}
          icon={<ShoppingCart className="h-4 w-4" />}
          accent="cyan"
        />
        <StatCard
          label="Mijozlar qarzi"
          value={fmtMoney(kpi.totalDebt)}
          hint={`${kpi.debtorCount} ta qarzdor${kpi.dueTodayCount > 0 ? ` · ${kpi.dueTodayCount} ta va'da bugun!` : ""}`}
          icon={<Users className="h-4 w-4" />}
          accent={kpi.dueTodayCount > 0 ? "destructive" : kpi.totalDebt > 0 ? "warning" : "primary"}
        />
      </div>

      {features.offlineAiAssistant && aiBrief && (
        <div
          data-testid="dash-ai-brief"
          className="rounded-xl border border-primary/30 bg-primary/5 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-primary inline-flex items-center gap-1.5">
              <Bot className="h-4 w-4" /> AI Kundalik Brifing:
            </span>
            <Badge variant="outline" className="text-[11px]">
              Bot zakaz: {aiBrief.pendingTgOrdersCount} ta
            </Badge>
            <Badge variant="outline" className="text-[11px]">
              Kirish kerak: {aiBrief.customerAlerts.length} do&apos;kon
            </Badge>
            <Badge
              variant={aiBrief.creditRisks.length > 0 ? "destructive" : "outline"}
              className="text-[11px]"
            >
              Qarz xavfi: {aiBrief.creditRisks.length} ta
            </Badge>
            <Badge variant="outline" className="text-[11px]">
              Kam qolgan: {aiBrief.lowStockProducts.length} xil
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => {
                setAiDefaultTab("forecast");
                setAiOpen(true);
              }}
            >
              Yuk &amp; Reja
            </Button>
            {aiBrief.creditRisks.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px] border-rose-500/40 text-rose-500"
                onClick={() => {
                  setAiDefaultTab("risk");
                  setAiOpen(true);
                }}
              >
                Xavflar ({aiBrief.creditRisks.length})
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Main Chart + Quick Pinned/Sold/Chart Products */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-4 min-w-0">
        <div className="rounded-xl border bg-card p-4 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Soatlik sotuv grafigi</h2>
              <p className="text-xs text-muted-foreground">Bugungi soatlar kesimidagi tushum</p>
            </div>
            <Link to="/reports" className="text-xs text-primary hover:underline flex items-center gap-1">
              Kunlik jadval <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="h-[220px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={hourlyChart}>
                <defs>
                  <linearGradient id="dashRevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="hour" tick={{ fontSize: 11 }} stroke="#71717a" />
                <YAxis
                  tick={{ fontSize: 10 }}
                  stroke="#71717a"
                  width={54}
                  tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                />
                <Tooltip
                  formatter={(val: number) => [fmtMoney(val), "Tushum"]}
                  contentStyle={{
                    background: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="total"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#dashRevGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Selected / Sold / Chart products */}
        <div className="rounded-xl border bg-card p-4 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-semibold">Mahsulotlar kesimi</h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setProdTab("sold")}
                className={cn(
                  "px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1",
                  prodTab === "sold" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                )}
              >
                <Flame className="h-3 w-3" /> Bugun sotilgan
              </button>
              <button
                type="button"
                onClick={() => setProdTab("pinned")}
                className={cn(
                  "px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1",
                  prodTab === "pinned" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                )}
              >
                <Star className="h-3 w-3" /> Belgilangan
              </button>
              <button
                type="button"
                onClick={() => setProdTab("chart")}
                className={cn(
                  "px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1",
                  prodTab === "chart" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                )}
              >
                <BarChart3 className="h-3 w-3" /> Grafik
              </button>
            </div>
          </div>

          <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
            {prodTab === "sold" ? (
              todayProductBreakdown.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  Bugun hali sotuv qilinmagan
                </div>
              ) : (
                todayProductBreakdown.map((item) => (
                  <div
                    key={item.product_id}
                    className="flex items-center justify-between gap-2 rounded-lg border bg-background/50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.name}</div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {fmtNum(item.qty)} {item.unit}
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-primary shrink-0">
                      {fmtMoney(item.total)}
                    </div>
                  </div>
                ))
              )
            ) : displayedProducts.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                Bu ro'yxatda mahsulot yo'q
              </div>
            ) : (
              displayedProducts.slice(0, 15).map((item) => (
                <div
                  key={item.product_id}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-background/50 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate flex items-center gap-1">
                      {item.pinned && <Star className="h-3 w-3 text-amber-400 fill-amber-400 shrink-0" />}
                      <span className="truncate">{item.name}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono">
                      Jami sotilgan: {fmtNum(item.sold_qty ?? 0)}
                    </div>
                  </div>
                  <div className="font-mono font-semibold text-primary shrink-0">
                    {fmtMoney(item.sell_price)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Branches + Recent Sales */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
        {branchBreakdown.length > 0 && (
          <div className="rounded-xl border bg-card p-4 space-y-2.5">
            <h2 className="text-sm font-semibold">Filiallar (bugun)</h2>
            <div className="space-y-2">
              {branchBreakdown.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between rounded-lg border bg-background/40 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium">{b.name}</div>
                    <div className="text-[11px] text-muted-foreground">{b.count} ta sotuv</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-primary">{fmtMoney(b.rev)}</div>
                    <div className="text-[11px] text-emerald-400">+{fmtMoney(b.prof)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={cn("rounded-xl border bg-card p-4 space-y-2.5", branchBreakdown.length === 0 && "lg:col-span-2")}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">So'nggi sotuvlar (bugun)</h2>
            <Link to="/sales" className="text-xs text-primary hover:underline flex items-center gap-1">
              Barchasi <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {todaySales.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">Bugun sotuvlar yo'q</div>
          ) : (
            <div className="space-y-1.5">
              {todaySales.slice(0, 6).map((s) => (
                <Link
                  key={s.id}
                  to="/sales/$id"
                  params={{ id: s.id }}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-background/40 px-3 py-2 text-xs hover:border-primary/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {s.customers?.name ?? s.customer_name ?? "⚠️ Mijozsiz"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {fmtDate(s.created_at)} · {s.items?.length ?? 0} xil mahsulot
                    </div>
                  </div>
                  <div className="text-right font-mono shrink-0">
                    <div className="font-semibold">{fmtMoney(s.total_sale)}</div>
                    {s.remaining_debt > 0 && (
                      <div className="text-[10px] text-amber-400">Qarz: {fmtMoney(s.remaining_debt)}</div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-[11px] text-muted-foreground/40 pt-2 select-none pointer-events-none">
        Dasturchi: MuzaffarZed
      </div>

      {features.offlineAiAssistant && (
        <OfflineAiDialog open={aiOpen} onOpenChange={setAiOpen} defaultTab={aiDefaultTab} />
      )}
    </div>
  );
}
