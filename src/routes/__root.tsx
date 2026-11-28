import { Outlet, Link, createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import appCss from "../styles.css?url";
import { AuthProvider } from "@/lib/auth-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { PwaInstallPrompt } from "@/components/pwa-prompt";
import { TelegramBotSyncListener } from "@/components/layout/TelegramBotSyncListener";
import { useEffect, useState } from "react";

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
    <html lang="uz" className="dark">
      <head>
        <HeadContent />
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
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: false } } }));

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        {mounted ? (
          <>
            <Outlet />
            <TelegramBotSyncListener />
            <PwaInstallPrompt />
            <Toaster richColors theme="dark" position="top-right" />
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
