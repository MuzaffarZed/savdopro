import { useEffect } from "react";
import { subscribeLocalDB, getSyncNetworkConfig } from "@/lib/local-db";
import {
  consumeNetworkJoinUrlParams,
  pushLocalChangesToNetwork,
  refreshPendingStatus,
} from "@/lib/network-sync";
import { toast } from "sonner";

/**
 * Orqa fonda avtomatik tarmoq sinxronizatori:
 * - Ilova ochilganda URL (?joinServer=...&joinCode=...) orqali tezkor ulanishni qabul qiladi
 * - Internet chiqqanda (online event) va har bir yangi sotuv/to'lovdan 2 soniya o'tib
 *   kutayotgan ma'lumotlarni markaziy serverga jimgina uzatadi
 * - Oflayn paytda xatolik bilan ishchiga xalaqit bermaydi
 * Dasturchi: MuzaffarZed
 */
export function NetworkSyncListener() {
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;

    const triggerSync = async () => {
      if (!alive) return;
      const cfg = await getSyncNetworkConfig();
      await refreshPendingStatus();
      if (!cfg.enabled || !cfg.autoSync) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      await pushLocalChangesToNetwork({ silent: true });
    };

    void consumeNetworkJoinUrlParams().then((joined) => {
      if (joined) {
        toast.success("Yagona tarmoq sozlamalari qabul qilindi!");
      }
      void triggerSync();
    });

    const unsubDb = subscribeLocalDB((store) => {
      if (!store || store === "sales" || store === "payments" || store === "customers" || store === "products" || store === "meta") {
        void refreshPendingStatus();
        if (store !== "meta") {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => void triggerSync(), 2200);
        }
      }
    });

    const onOnline = () => {
      void triggerSync();
    };
    const onOffline = () => {
      void refreshPendingStatus();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const interval = setInterval(() => {
      void triggerSync();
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
