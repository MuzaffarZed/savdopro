import { useEffect } from "react";
import { exportFullBackup, subscribeLocalDB, getSyncNetworkConfig } from "@/lib/local-db";
import {
  consumeNetworkJoinUrlParams,
  pullCatalogFromNetwork,
  pushLocalChangesToNetwork,
  refreshPendingStatus,
} from "@/lib/network-sync";
import { isAndroidNativeApp, saveNativeAutoBackup } from "@/lib/native-bridge";
import { saveNasiyaSettings } from "@/lib/nasiya-notify";
import { getLastAutoBackupMeta, saveAutoBackupMeta } from "@/lib/safety-pin";
import { localDateISO } from "@/lib/format";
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

    let backupInFlight = false;
    const maybeRunSilentAutoBackup = async (forceQuick = false) => {
      if (!alive || backupInFlight) return;
      const meta = getLastAutoBackupMeta();
      const lastTs = meta?.savedAt ? new Date(meta.savedAt).getTime() : 0;
      const minInterval = forceQuick ? 30 * 60_000 : 4 * 60 * 60_000;
      if (Date.now() - lastTs < minInterval) return;

      backupInFlight = true;
      try {
        const bundle = await exportFullBackup();
        const jsonText = JSON.stringify(bundle);
        const fileName = `SavdoPro_AutoBackup_${localDateISO(new Date())}.json`;
        const nativeSaved = saveNativeAutoBackup(fileName, jsonText);
        saveAutoBackupMeta(
          {
            savedAt: new Date().toISOString(),
            fileName,
            salesCount: bundle.data?.sales?.length ?? 0,
            customersCount: bundle.data?.customers?.length ?? 0,
            nativeSaved,
          },
          jsonText
        );
      } catch {
        // Zaxira jim ishlaydi, foydalanuvchiga xalaqit bermaydi
      } finally {
        backupInFlight = false;
      }
    };

    const triggerSync = async (alsoPull = false) => {
      if (!alive) return;
      const cfg = await getSyncNetworkConfig();
      const status = await refreshPendingStatus();
      if ((status?.pendingCount ?? 0) >= 15) {
        void maybeRunSilentAutoBackup(true);
      } else {
        void maybeRunSilentAutoBackup(false);
      }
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
    const onSetSmsMode = (ev: Event) => {
      const mode = (ev as CustomEvent<{ mode?: "auto" | "composer" }>).detail?.mode;
      if (mode === "auto" || mode === "composer") {
        saveNasiyaSettings({ deviceSmsMode: mode });
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("savdopro:set-sms-mode", onSetSmsMode);

    const interval = setInterval(() => {
      void triggerSync(true);
    }, isAndroidNativeApp() ? 45000 : 30000);

    return () => {
      alive = false;
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubDb();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("savdopro:set-sms-mode", onSetSmsMode);
      clearInterval(interval);
    };
  }, []);

  return null;
}
