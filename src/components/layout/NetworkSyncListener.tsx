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
 * Orqa fonda 2 tomonlama avtomatik tarmoq sinxronizatori (APK <-> Cloud <-> Website):
 * - Ilova ochilganda URL (?joinServer=...&joinCode=...) orqali tezkor ulanishni qabul qiladi
 * - Ham APK da, ham Veb-saytda (muzaffarzed.github.io/savdopro/) barcha mahsulot,
 *   mijoz (do'kon rasmi va GPS lokatsiyasi bilan), sotuv va to'lovlarni 2 tomonlama almashadi
 * - Internet chiqqanda va har bir yangi sotuv/to'lovdan ~2 soniya o'tib markazga yuboradi
 * Dasturchi: MuzaffarZed
 */
export function NetworkSyncListener() {
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;

    const triggerSync = async (alsoPull = false) => {
      if (!alive) return;
      const cfg = await getSyncNetworkConfig();
      await refreshPendingStatus();
      if (!cfg.enabled || !cfg.networkCode || !cfg.autoSync) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const pushRes = await pushLocalChangesToNetwork({ silent: true });
      if (alsoPull && pushRes.ok) {
        await pullCatalogFromNetwork({ skipPush: true }).catch(() => null);
      }
    };

    void consumeNetworkJoinUrlParams().then((joined) => {
      if (joined) {
        toast.success("Yagona tarmoq sozlamalari qabul qilindi!");
      }
      void triggerSync(true);
    });

    const unsubDb = subscribeLocalDB((store) => {
      if (
        !store ||
        store === "sales" ||
        store === "payments" ||
        store === "expenses" ||
        store === "returns" ||
        store === "cash_handovers" ||
        store === "customers" ||
        store === "products" ||
        store === "meta"
      ) {
        void refreshPendingStatus();
        if (store !== "meta") {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => void triggerSync(false), 2000);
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
    }, isAndroidNativeApp() ? 45000 : 30000);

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
