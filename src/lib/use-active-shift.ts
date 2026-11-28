import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getLocalActiveShift, getLocalOpenShifts, subscribeLocalDB } from "./local-db";

export function useActiveShift(warehouseId?: string) {
  const qc = useQueryClient();

  useEffect(() => {
    return subscribeLocalDB((store) => {
      if (!store || store === "shifts") {
        void qc.invalidateQueries({ queryKey: ["active-shift"] });
      }
    });
  }, [qc]);

  return useQuery({
    queryKey: ["active-shift", warehouseId ?? null],
    queryFn: async () => getLocalActiveShift(warehouseId),
  });
}

export function useOpenShifts() {
  const qc = useQueryClient();

  useEffect(() => {
    return subscribeLocalDB((store) => {
      if (!store || store === "shifts") {
        void qc.invalidateQueries({ queryKey: ["open-shifts"] });
      }
    });
  }, [qc]);

  return useQuery({
    queryKey: ["open-shifts"],
    queryFn: async () => getLocalOpenShifts(),
  });
}
