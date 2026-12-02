import { useEffect } from "react";
import { startTelegramBotAutoPolling } from "@/lib/telegram-service";

/**
 * SavdoPro Enterprise - Background Telegram Bot Poller (Unified Singleton)
 * Ilova ochiq paytda va Telegramdan qaytib kelgan zahoti barcha tugma buyruqlariga javob qaytaradi.
 * Dasturchi: MuzaffarZed
 */
export function TelegramBotSyncListener() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    return startTelegramBotAutoPolling(3500);
  }, []);

  return null;
}
