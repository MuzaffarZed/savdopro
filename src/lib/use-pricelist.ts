import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  getLocalPricelist,
  setLocalDefaultMarkup,
  upsertLocalOverride,
  deleteLocalOverride,
  deleteAllLocalOverrides,
  subscribeLocalDB,
} from "./local-db";

export type PricelistOverride = { markup?: number; price?: number };

export function usePricelist() {
  const qc = useQueryClient();

  useEffect(() => {
    return subscribeLocalDB((store) => {
      if (!store || store === "pricelist_overrides" || store === "meta" || store === "products") {
        void qc.invalidateQueries({ queryKey: ["local-pricelist"] });
      }
    });
  }, [qc]);

  const q = useQuery({
    queryKey: ["local-pricelist"],
    queryFn: async () => getLocalPricelist(),
    staleTime: 5_000,
  });

  return {
    defaultMarkup: q.data?.defaultMarkup ?? 0,
    overrides: q.data?.overrides ?? {},
    isLoading: q.isLoading,
  };
}

export async function setDefaultMarkup(markup: number) {
  await setLocalDefaultMarkup(markup);
}

export async function upsertOverride(productId: string, override: PricelistOverride) {
  await upsertLocalOverride(productId, override);
}

export async function deleteOverride(productId: string) {
  await deleteLocalOverride(productId);
}

export async function deleteAllOverrides() {
  await deleteAllLocalOverrides();
}
