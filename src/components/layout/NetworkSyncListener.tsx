import { useEffect } from "react";
import { subscribeLocalDB, getSyncNetworkConfig } from "@/lib/local-db";
import {
  consumeNetworkJoinUrlParams,
  pullCatalogFromNetwork,
  pushLocalChangesToNetwork,
  refreshPendingStatus,
} from "@/lib/network-sync";
import { isAndroidNativeApp } from "@/lib/native-bridge";
import { toast } from "sonner";

/**
 * Orqa fonda avtomatik tarmoq sinxronizatori:
 * - Ilova ochilganda URL (?joinServer=...&joinCode=...) orqali tezkor ulanishni qabul qiladi
 * - Veb-sayt (muzaffarzed.github.io/savdopro/) brauzerda ochilganda barcha telefonlardan tushgan
 *   mahsulot, mijoz, sotuv va to'lovlarni ham avtomatik tortib ko'rsatadi
 * - Internet chiqqanda va har bir yangi sotuv/to'lovdan 2 soniya o'tib markazga yuboradi
 * Dasturchi: MuzaffarZed
 */
export function NetworkSyncListener() {
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;
    const isWebBrowser = !isAndroidNativeApp();

    const triggerSync = async (alsoPullOnWeb = false) => {
      if (!alive) return;
      const cfg = await getSyncNetworkConfig();
      await refreshPendingStatus();
      if (!cfg.enabled || !cfg.autoSync) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      await pushLocalChangesToNetwork({ silent: true });
      if (isWebBrowser && alsoPullOnWeb) {
        await pullCatalogFromNetwork().catch(() => null);
      }
    };

    void consumeNetworkJoinUrlParams().then((joined) => {
      if (joined) {
        toast.success("Yagona tarmoq sozlamalari qabul qilindi!");
      }
      void triggerSync(true);
    });

    const unsubDb = subscribeLocalDB((store) => {
      if (!store || store === "sales" || store === "payments" || store === "customers" || store === "products" || store === "meta") {
        void refreshPendingStatus();
        if (store !== "meta") {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => void triggerSync(false), 2200);
        }
      }
    });

    const onOnline = () => {
      void triggerSync(true);
    };
    const onOffline = () => {
      void refreshPendingStatus();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const interval = setInterval(() => {
      void triggerSync(true);
    }, 45000);

    return () => {
      alive = false;
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubDb();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(interval);
    };
  }, []);

  return null;
}
