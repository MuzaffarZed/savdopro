import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BUSINESS_DAY_CUTOFF_HOUR, localDateISO } from "./format";

/**
 * Next 02:00 AM rollover timestamp (ms) in local timezone.
 */
export function msUntilNextBusinessDayCutoff(now = new Date()): number {
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    BUSINESS_DAY_CUTOFF_HOUR,
    0,
    0,
    250
  );
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return Math.max(1000, target.getTime() - now.getTime());
}

/**
 * Automatically rolls over active business day right at 02:00 AM (kechasi soat 2 da)
 * without losing selected historical dates if the user is browsing past days.
 */
export function useBusinessDayRollover(
  selectedDate?: string,
  setSelectedDate?: (nextDate: string) => void
): string {
  const qc = useQueryClient();
  const [currentDay, setCurrentDay] = useState<string>(() => localDateISO());
  const prevDayRef = useRef<string>(currentDay);
  const selectedRef = useRef<string | undefined>(selectedDate);
  selectedRef.current = selectedDate;

  useEffect(() => {
    const syncDayNow = (showNotice = false) => {
      const actual = localDateISO();
      if (actual !== prevDayRef.current) {
        const oldDay = prevDayRef.current;
        prevDayRef.current = actual;
        setCurrentDay(actual);
        if (setSelectedDate && selectedRef.current === oldDay) {
          setSelectedDate(actual);
        }
        void qc.invalidateQueries();
        if (showNotice) {
          toast.info("Soat 02:00 — Yangi kungi toza grafik boshlandi!", {
            description: `Yangi ish kuni: ${actual}`,
          });
        }
      }
    };

    let timer: ReturnType<typeof setTimeout> | null = null;
    const armTimer = () => {
      if (timer) clearTimeout(timer);
      const waitMs = Math.min(msUntilNextBusinessDayCutoff(), 2147483647);
      timer = setTimeout(() => {
        syncDayNow(true);
        armTimer();
      }, waitMs);
    };
    armTimer();

    const onWake = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      syncDayNow(true);
      armTimer();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [qc, setSelectedDate]);

  return currentDay;
}
