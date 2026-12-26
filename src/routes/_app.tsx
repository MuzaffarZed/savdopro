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
  payments: ["payments-history", "dash-payments-today", "daily-report-payments", "customers", "customer", "customer-payments", "active-shift", "open-shifts", "shifts", "boss-overview", "local-db-stats"],
  shifts: ["active-shift", "open-shifts", "shifts"],
  purchases: ["purchases", "pos-catalog", "inventory-catalog", "batches", "local-db-stats"],
  transfers: ["transfers-raw", "transfer-audit", "transfer-stock", "inventory-catalog", "batches"],
  damages: ["damages", "damage-stock", "pos-catalog", "inventory-catalog", "batches"],
  branches: ["branches", "warehouses", "warehouses-all", "daily-report-sales"],
  warehouses: ["warehouses", "warehouses-all", "branches"],
  audit_logs: ["audit-logs", "transfer-audit"],
  telegram_orders: ["telegram-orders", "pos-catalog"],
  cash_handovers: ["cash-handovers", "boss-overview"],
  meta: ["sync-config", "local-pricelist", "local-db-stats"],
};

export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

const NAV: { to: string; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { to: "/pos", label: "POS — Sotuv", icon: ScanBarcode },
  { to: "/boss", label: "Boshliq nazorati", icon: Crown },
  { to: "/dashboard", label: "Boshqaruv paneli", icon: LayoutDashboard },
  { to: "/products", label: "Mahsulotlar", icon: Package },
  { to: "/pricelist", label: "Narxnoma", icon: Tag },
  { to: "/customers", label: "Mijozlar", icon: Users },
  { to: "/payments", label: "To'lovlar tarixi", icon: Wallet },
  { to: "/sales", label: "Sotuvlar", icon: ShoppingCart },
  { to: "/daily-report", label: "Kunlik jadval (Grafik)", icon: CalendarDays },
  { to: "/reports", label: "Hisobotlar", icon: FileBarChart },
  { to: "/tarmoq", label: "Tarmoq & Yangilanish", icon: Wifi },
  { to: "/shifts", label: "Smena (Kassa)", icon: Clock },
  { to: "/inventory", label: "Astatka (Qoldiqlar)", icon: Boxes },
  { to: "/purchases", label: "Xaridlar (Kirim)", icon: Warehouse },
  { to: "/transfers", label: "Transferlar", icon: ArrowRightLeft },
  { to: "/damages", label: "Brak (Defekt)", icon: AlertTriangle },
  { to: "/warehouses", label: "Skladlar", icon: Warehouse },
  { to: "/branches", label: "Filiallar", icon: Building2 },
  { to: "/telegram-notifications", label: "Telegram bot", icon: Bot },
  { to: "/audit", label: "Audit jurnal", icon: History },
  { to: "/settings", label: "Sozlamalar", icon: Settings },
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
      <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r bg-sidebar">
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

        <nav className="flex-1 overflow-y-auto p-2">
          <div className="mb-2 px-2 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Mustaqil Tizim
          </div>
          {visibleNav.map((item) => {
            const active = pathname === item.to || pathname.startsWith(item.to + "/");
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "")} />
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setBackupOpen(true)}
            className="mt-1 w-full flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-emerald-400 hover:bg-emerald-500/10 transition-colors"
          >
            <Database className="h-4 w-4 shrink-0" />
            Baza & Zaxira (Import)
          </button>
        </nav>

        <div className="border-t p-3 space-y-2">
          <div className="flex items-center gap-2.5">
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
            {(hasPinLock || !isAndroidNativeApp()) && (
              <Button
                size="icon"
                variant="ghost"
                onClick={() => {
                  lockWebPinSession();
                  setPinLocked(true);
                }}
                title="Ekranni PIN bilan qulflash"
              >
                <Lock className={cn("h-4 w-4", hasPinLock ? "text-amber-400" : "text-muted-foreground")} />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              asChild
              title="Sozlamalar (Funksiyalarni yoqish/o'chirish)"
            >
              <Link to="/settings">
                <Settings className="h-4 w-4" />
              </Link>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => {
                void checkForFastUpdateNow().then((r) => toast.info(r.message));
              }}
              title="Yangilanishni tekshirish"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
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
          <div className="lg:hidden border-b bg-sidebar max-h-[72vh] overflow-y-auto z-40">
            <nav className="p-2 grid grid-cols-2 gap-1">
              {visibleNav.map((item) => {
                const active = pathname === item.to || pathname.startsWith(item.to + "/");
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium",
                      active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent/60"
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active && "text-primary")} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setBackupOpen(true);
                }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-emerald-400 bg-emerald-500/10"
              >
                <Database className="h-4 w-4 shrink-0" />
                <span className="truncate">Baza & Zaxira</span>
              </button>
            </nav>
          </div>
        )}

        {/* Mobile bottom nav */}
        <nav className="lg:hidden order-last fixed bottom-0 left-0 right-0 z-30 flex border-t bg-sidebar safe-nav-bottom">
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
                  className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]", active ? "text-primary font-medium" : "text-muted-foreground")}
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
