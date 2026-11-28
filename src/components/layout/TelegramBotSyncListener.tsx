import { useEffect } from "react";
import { pollTelegramBotUpdates, loadTelegramSettings } from "@/lib/telegram-service";

/**
 * SavdoPro Enterprise - Background Telegram Bot Poller
 * Faqat internet mavjud bo'lganda va bot tokeni kiritilganda fon rejimida ishlaydi.
 * Oflayn rejimda hech qanday tarmoq urinishi qilmaydi!
 * Dasturchi: MuzaffarZed
 */
export function TelegramBotSyncListener() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      if (stopped) return;
      timer = setTimeout(async () => {
        if (stopped) return;
        const settings = loadTelegramSettings();
        if (settings.botToken && navigator.onLine) {
          try {
            await pollTelegramBotUpdates();
          } catch {
            // silent catch
          }
        }
        const nextDelay = document.visibilityState === "visible" ? 6000 : 20000;
        scheduleNext(nextDelay);
      }, delayMs);
    };

    scheduleNext(3000);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && !stopped && navigator.onLine) {
        if (timer) clearTimeout(timer);
        scheduleNext(800);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return null;
}
