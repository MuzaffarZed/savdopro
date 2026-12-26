import { useEffect } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  flushNativePendingTelegramOrders,
  startTelegramBotAutoPolling,
} from "@/lib/telegram-service";

/**
 * SavdoPro Enterprise - Background Telegram Bot Poller & Native SMS Confirmation Listener
 * Ilova ochiq paytda va Telegramdan qaytib kelgan zahoti barcha tugma buyruqlariga javob qaytaradi.
 * Dasturchi: MuzaffarZed
 */
export function TelegramBotSyncListener() {
  const qc = useQueryClient();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const drainOrders = () => {
      void flushNativePendingTelegramOrders().then((n) => {
        if (n > 0) {
          void qc.invalidateQueries({ queryKey: ["telegram-orders"] });
        }
      });
    };
    drainOrders();
    const stopBot = startTelegramBotAutoPolling(350);
    const onSmsResult = (ev: Event) => {
      const d = (ev as CustomEvent<{ ok?: boolean; mode?: string; phone?: string; reason?: string }>).detail;
      if (!d) return;
      if (d.ok) {
        toast.success(`SMS mijozga yetkazildi${d.phone ? ` (${d.phone})` : ""} ✓`);
      } else if (d.reason) {
        toast.warning(`${d.reason} — SMS ilovasi ochildi`);
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") drainOrders();
    };
    window.addEventListener("savdopro:sms-result", onSmsResult);
    window.addEventListener("focus", drainOrders);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopBot();
      window.removeEventListener("savdopro:sms-result", onSmsResult);
      window.removeEventListener("focus", drainOrders);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [qc]);

  return null;
}
