import { Outlet, Link, createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import appCss from "../styles.css?url";
import { AuthProvider } from "@/lib/auth-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { PwaInstallPrompt } from "@/components/pwa-prompt";
import { TelegramBotSyncListener } from "@/components/layout/TelegramBotSyncListener";
import { useEffect, useState } from "react";
import { getNativeBridge } from "@/lib/native-bridge";
import { exportFullBackup, restoreFullBackup, type SavdoProBackupBundle } from "@/lib/local-db";
import { useThemeConfig } from "@/lib/theme";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Sahifa topilmadi</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          So'ralgan sahifa topilmadi yoki ko'chirilgan.
        </p>
        <div className="mt-6">
          <Link
            to="/pos"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Bosh sahifaga qaytish
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" },
      { title: "SavdoPro — Mustaqil Kassa & POS ERP" },
      { name: "description", content: "SavdoPro: Mustaqil oflayn va onlayn savdo, erkin narxlar, cheksiz mahsulotlar va nasiya hisobi." },
      { name: "author", content: "SavdoPro — MuzaffarZed" },
      { name: "theme-color", content: "#090D16" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "SavdoPro" },
      { name: "application-name", content: "SavdoPro" },
    ],
    links: [
      { rel: "manifest", href: `${import.meta.env.BASE_URL}manifest.json` },
      { rel: "icon", type: "image/png", href: `${import.meta.env.BASE_URL}favicon.png` },
      { rel: "apple-touch-icon", href: `${import.meta.env.BASE_URL}savdopro_logo.png` },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" className="dark" data-accent="emerald" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var r=localStorage.getItem("savdopro_theme_v1");var c=r?JSON.parse(r):{};var m=c.mode==="light"?"light":"dark";var a=c.accent==="cobalt"?"cobalt":"emerald";var d=document.documentElement;d.classList.remove("dark","light");d.classList.add(m);d.setAttribute("data-accent",a);d.style.colorScheme=m;var mt=document.querySelector('meta[name="theme-color"]');if(mt)mt.setAttribute("content",m==="light"?"#F4F6F8":"#10131A");}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const [mounted, setMounted] = useState(false);
  const themeCfg = useThemeConfig();
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: false } } }));

  useEffect(() => {
    const runOriginMigrationIfNeeded = async () => {
      try {
        const bridge = getNativeBridge();
        if (typeof window === "undefined") {
          setMounted(true);
          return;
        }
        // 1) Eski APK virtual domenidan ma'lumotlarni bir martalik ko'chirib olish
        if (window.location.search.includes("sp_migrate_export=1") && bridge?.completeOriginMigration) {
          const bundle = await exportFullBackup();
          const lsSnapshot: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("savdopro_")) {
              const v = localStorage.getItem(k);
              if (v !== null) lsSnapshot[k] = v;
            }
          }
          bridge.completeOriginMigration(JSON.stringify({ bundle, localStorage: lsSnapshot }));
          return;
        }
        // 2) Yangi mustaqil domen (muzaffarzed.github.io/savdopro/) da ma'lumotlarni tiklash
        if (bridge?.consumePendingOriginMigration) {
          const raw = bridge.consumePendingOriginMigration();
          if (raw && raw.trim().startsWith("{")) {
            const parsed = JSON.parse(raw) as {
              bundle?: SavdoProBackupBundle;
              localStorage?: Record<string, string>;
            };
            if (parsed.bundle?.data) {
              await restoreFullBackup(parsed.bundle, "merge");
            }
            if (parsed.localStorage) {
              for (const [k, v] of Object.entries(parsed.localStorage)) {
                if (k.startsWith("savdopro_") && v) {
                  localStorage.setItem(k, v);
                }
              }
            }
            await qc.invalidateQueries();
          }
        }
      } catch {
        // Ignore migration error gracefully
      } finally {
        setMounted(true);
      }
    };

    void runOriginMigrationIfNeeded();
  }, [qc]);

  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        {mounted ? (
          <>
            <Outlet />
            <TelegramBotSyncListener />
            <PwaInstallPrompt />
            <Toaster richColors theme={themeCfg.mode} position="top-right" />
          </>
        ) : (
          <div className="flex min-h-screen items-center justify-center bg-background">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        )}
      </AuthProvider>
    </QueryClientProvider>
  );
}
