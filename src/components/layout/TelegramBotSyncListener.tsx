import { useEffect } from "react";
import { toast } from "sonner";
import { startTelegramBotAutoPolling } from "@/lib/telegram-service";

/**
 * SavdoPro Enterprise - Background Telegram Bot Poller & Native SMS Confirmation Listener
 * Ilova ochiq paytda va Telegramdan qaytib kelgan zahoti barcha tugma buyruqlariga javob qaytaradi.
 * Dasturchi: MuzaffarZed
 */
export function TelegramBotSyncListener() {
  useEffect(() => {
    if (typeof window === "undefined") return;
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
    window.addEventListener("savdopro:sms-result", onSmsResult);
    return () => {
      stopBot();
      window.removeEventListener("savdopro:sms-result", onSmsResult);
    };
  }, []);

  return null;
}
