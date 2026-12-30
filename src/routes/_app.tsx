import { createFileRoute, Outlet, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import {
  Loader2,
  LayoutDashboard,
  Package,
  Boxes,
  Warehouse,
  Users,
  ShoppingCart,
  Building2,
  ScanBarcode,
  ArrowRightLeft,
  FileBarChart,
  Clock,
  Menu,
  X,
  Tag,
  AlertTriangle,
  CalendarDays,
  History,
  Bot,
  Database,
  ShieldCheck,
  Crown,
  Wifi,
  RefreshCw,
  Wallet,
  Lock,
  Settings,
  Sun,
  Moon,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Suspense, lazy, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { subscribeLocalDB } from "@/lib/local-db";
import { NetworkSyncListener } from "@/components/layout/NetworkSyncListener";
import { WebPinGate } from "@/components/layout/WebPinGate";
import { getWebPinConfig, lockWebPinSession, shouldRequireWebPin } from "@/lib/web-lock";
import { isAndroidNativeApp } from "@/lib/native-bridge";
import {
  getNetworkSyncState,
  subscribeNetworkSyncState,
} from "@/lib/network-sync";
import {
  APP_VERSION_NAME,
  applyWebBrowserReload,
  checkForFastUpdateNow,
} from "@/lib/ota-client";
import { useFeatureFlags } from "@/lib/feature-settings";
import { toggleThemeMode, useThemeConfig } from "@/lib/theme";
import { toast } from "sonner";

const BackupAndImportDialog = lazy(() =>
  import("@/components/layout/BackupAndImportDialog").then((m) => ({
    default: m.BackupAndImportDialog,
  }))
);

const STORE_TO_QUERY_PREFIXES: Record<string, string[]> = {
  products: ["pos-catalog", "products", "products-all-for-filter", "inventory-catalog", "local-products-order", "local-db-stats"],
  batches: ["pos-catalog", "inventory-catalog", "batches", "transfer-stock", "damage-stock", "local-db-stats"],
  pricelist_overrides: ["pos-catalog", "local-pricelist", "pricelist-overrides", "inventory-catalog"],
  customers: ["customers", "customer", "customer-sales", "customer-payments", "customers-last-sale-bundle", "customer-last-sale", "customers-telegram-list", "local-db-stats"],
  customer_product_prices: ["customer-last-prices"],
  sales: ["sales", "sale", "dash-sales-today", "daily-report-sales", "customers-last-sale-bundle", "customer-last-sale", "customers", "customer", "customer-sales", "active-shift", "open-shifts", "shifts", "boss-overview", "users-network-workers", "local-db-stats"],
  payments: ["payments-history", "dash-payments-today", "daily-report-payments", "customers", "customer", "customer-payments", "customer-payments-all", "active-shift", "open-shifts", "shifts", "boss-overview", "local-db-stats"],
  shifts: ["active-shift", "open-shifts", "shifts"],
  purchases: ["purchases", "pos-catalog", "inventory-catalog", "batches", "local-db-stats"],
  transfers: ["transfers-raw", "transfer-audit", "transfer-stock", "inventory-catalog", "batches"],
  damages: ["damages", "damage-stock", "pos-catalog", "inventory-catalog", "batches"],
  branches: ["branches", "warehouses", "warehouses-all", "daily-report-sales"],
  warehouses: ["warehouses", "warehouses-all", "branches"],
  audit_logs: ["audit-logs", "transfer-audit"],
  telegram_orders: ["telegram-orders", "pos-catalog"],
  cash_handovers: ["cash-handovers", "boss-overview"],
  expenses: ["expenses", "daily-report-expenses", "boss-overview", "active-shift", "open-shifts", "shifts", "local-db-stats"],
  returns: ["returns", "daily-report-returns", "customers", "customer", "pos-catalog", "products", "boss-overview", "active-shift", "open-shifts", "shifts", "local-db-stats"],
  meta: ["sync-config", "local-pricelist", "local-db-stats"],
};

export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

type NavGroupId = "sales" | "catalog" | "warehouse" | "control";

const NAV_GROUPS: Array<{ id: NavGroupId; label: string }> = [
  { id: "sales", label: "Asosiy va Savdo" },
  { id: "catalog", label: "Katalog va Narx" },
  { id: "warehouse", label: "Ombor va Kirim" },
  { id: "control", label: "Nazorat va Tizim" },
];

const NAV: { to: string; label: string; group: NavGroupId; icon: React.ComponentType<{ className?: string }> }[] = [
  { to: "/pos", label: "POS — Sotuv", group: "sales", icon: ScanBarcode },
  { to: "/dashboard", label: "Boshqaruv paneli", group: "sales", icon: LayoutDashboard },
  { to: "/customers", label: "Mijozlar", group: "sales", icon: Users },
  { to: "/sales", label: "Sotuvlar", group: "sales", icon: ShoppingCart },
  { to: "/payments", label: "To'lovlar tarixi", group: "sales", icon: Wallet },
  { to: "/expenses", label: "Rasxodlar (Xarajat)", group: "sales", icon: Receipt },

  { to: "/products", label: "Mahsulotlar", group: "catalog", icon: Package },
  { to: "/pricelist", label: "Narxnoma", group: "catalog", icon: Tag },
  { to: "/daily-report", label: "Kunlik jadval (Grafik)", group: "catalog", icon: CalendarDays },

  { to: "/inventory", label: "Astatka (Qoldiqlar)", group: "warehouse", icon: Boxes },
  { to: "/purchases", label: "Xaridlar (Kirim)", group: "warehouse", icon: Warehouse },
  { to: "/transfers", label: "Transferlar", group: "warehouse", icon: ArrowRightLeft },
  { to: "/damages", label: "Brak (Defekt)", group: "warehouse", icon: AlertTriangle },
  { to: "/warehouses", label: "Skladlar", group: "warehouse", icon: Warehouse },
  { to: "/branches", label: "Filiallar", group: "warehouse", icon: Building2 },
  { to: "/shifts", label: "Smena (Kassa)", group: "warehouse", icon: Clock },

  { to: "/boss", label: "Boshliq nazorati", group: "control", icon: Crown },
  { to: "/reports", label: "Hisobotlar", group: "control", icon: FileBarChart },
  { to: "/telegram-notifications", label: "Telegram bot", group: "control", icon: Bot },
  { to: "/tarmoq", label: "Tarmoq & Yangilanish", group: "control", icon: Wifi },
  { to: "/audit", label: "Audit jurnal", group: "control", icon: History },
  { to: "/settings", label: "Sozlamalar", group: "control", icon: Settings },
];

const SECONDARY_WAREHOUSE_ROUTES = new Set([
  "/shifts",
  "/inventory",
  "/purchases",
  "/transfers",
  "/damages",
  "/warehouses",
  "/branches",
  "/audit",
]);

function AppLayout() {
  const { loading, profile } = useAuth();
  const features = useFeatureFlags();
  const themeCfg = useThemeConfig();
  const visibleNav = features.sidebarHideUnused
    ? NAV.filter((item) => !SECONDARY_WAREHOUSE_ROUTES.has(item.to))
    : NAV;
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [syncState, setSyncState] = useState(getNetworkSyncState);
  const [otaReadyVer, setOtaReadyVer] = useState<string | null>(null);
  const [pinLocked, setPinLocked] = useState<boolean>(() => shouldRequireWebPin());
  const [hasPinLock, setHasPinLock] = useState<boolean>(() => getWebPinConfig().enabled);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const dirtyStores = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubDb = subscribeLocalDB((store) => {
      if (store === "sync_meta") return;
      dirtyStores.add(store || "__all__");
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        const batch = Array.from(dirtyStores);
        dirtyStores.clear();
        if (batch.includes("__all__")) {
          void qc.invalidateQueries();
          return;
        }
        const prefixes = new Set<string>();
        for (const s of batch) {
          const mapped = STORE_TO_QUERY_PREFIXES[s];
          if (mapped) {
            for (const p of mapped) prefixes.add(p);
          } else {
            prefixes.add("__all__");
          }
        }
        if (prefixes.has("__all__")) {
          void qc.invalidateQueries();
          return;
        }
        for (const keyPrefix of prefixes) {
          void qc.invalidateQueries({ queryKey: [keyPrefix] });
        }
      }, 60);
    });
    const unsubSync = subscribeNetworkSyncState(() => {
      setSyncState(getNetworkSyncState());
    });
    const onOtaReady = (ev: Event) => {
      const custom = ev as CustomEvent<{ otaVersion?: string }>;
      setOtaReadyVer(custom.detail?.otaVersion || "yangi");
    };
    const onPinChanged = () => {
      setHasPinLock(getWebPinConfig().enabled);
      setPinLocked(shouldRequireWebPin());
    };
    const onNativeNavigate = (ev: Event) => {
      const target = (ev as CustomEvent<string>).detail;
      if (typeof target === "string" && target.startsWith("/")) {
        void navigate({ to: target as never });
      }
    };
    window.addEventListener("savdopro:ota-ready", onOtaReady);
    window.addEventListener("savdopro:web-pin-changed", onPinChanged);
    window.addEventListener("savdopro:navigate", onNativeNavigate);
    const webUpdateTimer = !isAndroidNativeApp()
      ? setTimeout(() => {
          void checkForFastUpdateNow().then((r) => {
            if (r.hasUpdate && r.remoteVersion) {
              setOtaReadyVer(r.remoteVersion);
            }
          });
        }, 2500)
      : null;
    return () => {
      unsubDb();
      unsubSync();
      if (flushTimer) clearTimeout(flushTimer);
      if (webUpdateTimer) clearTimeout(webUpdateTimer);
      window.removeEventListener("savdopro:ota-ready", onOtaReady);
      window.removeEventListener("savdopro:web-pin-changed", onPinChanged);
      window.removeEventListener("savdopro:navigate", onNativeNavigate);
    };
  }, [qc, navigate]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (pinLocked) {
    return <WebPinGate onUnlocked={() => setPinLocked(false)} />;
  }

  return (
    <div className="flex min-h-screen w-full bg-background">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r bg-sidebar">
        <div className="flex h-14 items-center gap-2.5 border-b px-4">
          <img
            src={`${import.meta.env.BASE_URL}savdopro_logo.png`}
            className="h-7 w-7 rounded-md object-cover shadow-sm"
            alt="SavdoPro"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
          <div className="text-sm font-semibold tracking-tight">SavdoPro</div>
        </div>

        <nav className="flex-1 overflow-y-auto p-2 space-y-3">
          {NAV_GROUPS.map((grp) => {
            const grpItems = visibleNav.filter((item) => item.group === grp.id);
            if (grpItems.length === 0) return null;
            return (
              <div key={grp.id} className="space-y-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                  {grp.label}
                </div>
                {grpItems.map((item) => {
                  const active = pathname === item.to || pathname.startsWith(item.to + "/");
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                        active
                          ? "bg-primary/12 text-primary font-semibold border border-primary/20"
                          : "text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground border border-transparent"
                      )}
                    >
                      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "")} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setBackupOpen(true)}
            className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-emerald-400 hover:bg-emerald-500/10 transition-colors"
          >
            <Database className="h-4 w-4 shrink-0" />
            Baza & Zaxira (Import)
          </button>
        </nav>

        <div className="border-t p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold uppercase">
              {(profile?.name ?? "M").slice(0, 2)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">{profile?.name ?? "Muzaffar"}</div>
              <Link
                to="/tarmoq"
                className={cn(
                  "truncate text-[10px] flex items-center gap-1 hover:underline",
                  syncState.status === "synced"
                    ? "text-emerald-400"
                    : syncState.status === "syncing"
                      ? "text-sky-400"
                      : syncState.status === "error"
                        ? "text-rose-400"
                        : "text-muted-foreground"
                )}
              >
                <ShieldCheck className="h-3 w-3 shrink-0" />
                {syncState.status === "synced"
                  ? "Tarmoq ulandi"
                  : syncState.status === "syncing"
                    ? "Sinxronlanmoqda..."
                    : syncState.status === "error"
                      ? "Tarmoqda xato"
                      : syncState.status === "offline"
                        ? `Oflayn (${syncState.pendingCount} kutilmoqda)`
                        : "Mustaqil rejim"}
              </Link>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {(hasPinLock || !isAndroidNativeApp()) && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => {
                    lockWebPinSession();
                    setPinLocked(true);
                  }}
                  title="Ekranni PIN bilan qulflash"
                >
                  <Lock className={cn("h-3.5 w-3.5", hasPinLock ? "text-amber-400" : "text-muted-foreground")} />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => {
                  const next = toggleThemeMode();
                  toast.success(next.mode === "light" ? "☀️ Kunduzgi tema yoqildi" : "🌙 Tungi tema yoqildi", { duration: 1100 });
                }}
                title={themeCfg.mode === "light" ? "Tungi temaga o'tish" : "Kunduzgi (quyosh) temaga o'tish"}
              >
                {themeCfg.mode === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5 text-amber-400" />}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                asChild
                title="Sozlamalar (Funksiyalarni yoqish/o'chirish)"
              >
                <Link to="/settings">
                  <Settings className="h-3.5 w-3.5" />
                </Link>
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => {
                  void checkForFastUpdateNow().then((r) => toast.info(r.message));
                }}
                title="Yangilanishni tekshirish"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div className="pt-0.5 text-[9px] text-muted-foreground/45 text-center font-mono select-none">
            v{APP_VERSION_NAME} · Dasturchi: MuzaffarZed
          </div>
        </div>
      </aside>

      {/* Mobile container */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <header className="lg:hidden flex h-12 items-center justify-between border-b bg-sidebar px-3 safe-top">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={`${import.meta.env.BASE_URL}savdopro_logo.png`}
              className="h-6 w-6 rounded-md object-cover shadow-sm shrink-0"
              alt="SavdoPro"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
            <div className="text-sm font-semibold shrink-0">SavdoPro</div>
            <Link
              to="/tarmoq"
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-medium truncate max-w-[110px]",
                syncState.status === "synced"
                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                  : syncState.status === "error"
                    ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
                    : "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
              )}
            >
              {syncState.pendingCount > 0 ? `${syncState.pendingCount} navbat` : profile?.name?.split(" ")[0] || "Mustaqil"}
            </Link>
          </div>
          <div className="flex items-center gap-1">
            {hasPinLock && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-amber-400"
                onClick={() => {
                  lockWebPinSession();
                  setPinLocked(true);
                }}
                aria-label="Mobil ekranni PIN bilan qulflash"
              >
                <Lock className="h-4 w-4" />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => {
                const next = toggleThemeMode();
                toast.success(next.mode === "light" ? "☀️ Kunduzgi tema" : "🌙 Tungi tema", { duration: 1100 });
              }}
              aria-label="Kunduzgi yoki Tungi temaga o'tish"
            >
              {themeCfg.mode === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4 text-amber-400" />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-sky-400"
              onClick={() => {
                void checkForFastUpdateNow().then((r) => toast.info(r.message));
              }}
              aria-label="Yangilanishni tekshirish"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-primary"
              asChild
              aria-label="Sozlamalar"
            >
              <Link to="/settings">
                <Settings className="h-4 w-4" />
              </Link>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-emerald-400"
              onClick={() => setBackupOpen(true)}
              aria-label="Baza va Zaxira"
            >
              <Database className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setMobileOpen((v) => !v)} aria-label="Menyu">
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        {/* Mobile slide-down menu */}
        {mobileOpen && (
          <div className="lg:hidden border-b bg-sidebar max-h-[75vh] overflow-y-auto z-40">
            <nav className="p-2.5 space-y-3">
              {NAV_GROUPS.map((grp) => {
                const grpItems = visibleNav.filter((item) => item.group === grp.id);
                if (grpItems.length === 0) return null;
                return (
                  <div key={grp.id} className="space-y-1">
                    <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {grp.label}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {grpItems.map((item) => {
                        const active = pathname === item.to || pathname.startsWith(item.to + "/");
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.to}
                            to={item.to}
                            className={cn(
                              "flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium",
                              active
                                ? "bg-primary/12 text-primary font-semibold border border-primary/25"
                                : "text-sidebar-foreground hover:bg-sidebar-accent/60 border border-transparent"
                            )}
                          >
                            <Icon className={cn("h-4 w-4 shrink-0", active && "text-primary")} />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setBackupOpen(true);
                }}
                className="w-full flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25"
              >
                <Database className="h-4 w-4 shrink-0" />
                <span>Baza & Zaxira (Import)</span>
              </button>
            </nav>
          </div>
        )}

        {/* Mobile bottom nav */}
        <nav className="lg:hidden order-last fixed bottom-0 left-0 right-0 z-30 flex gap-1 border-t bg-sidebar px-1.5 pt-1 safe-nav-bottom">
          {[
            NAV.find((i) => i.to === "/dashboard"),
            NAV.find((i) => i.to === "/pos"),
            NAV.find((i) => i.to === "/products"),
            NAV.find((i) => i.to === "/customers"),
            NAV.find((i) => i.to === "/reports"),
          ]
            .filter(Boolean)
            .map((item) => {
              if (!item) return null;
              const active = pathname === item.to;
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 min-h-[46px] text-[10px] transition-colors",
                    active ? "bg-primary/12 text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{item.label.split(" ")[0]}</span>
                </Link>
              );
            })}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden pb-[calc(4.25rem+env(safe-area-inset-bottom,0px))] lg:pb-0">
          {otaReadyVer && (
            <div className="mx-3 mt-3 lg:mx-6 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-sky-300">
                Tez yangilanish yuklandi ({otaReadyVer}) — 1 soniyada qo'llash tayyor
              </span>
              <Button size="sm" onClick={() => void applyWebBrowserReload(otaReadyVer)}>
                Yangilash
              </Button>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <NetworkSyncListener />
      {backupOpen && (
        <Suspense fallback={null}>
          <BackupAndImportDialog open={backupOpen} onOpenChange={setBackupOpen} />
        </Suspense>
      )}
    </div>
  );
}
