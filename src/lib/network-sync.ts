/**
 * SavdoPro Yagona Tarmoq Sinxronizatsiya Dvigateli (Offline-First Worker <-> Server <-> Boss PC)
 * Har ikkala markaziy server turini qo'llab-quvvatlaydi:
 *  1) "server"   -> Kompyuter / Cloudflare Worker D1 URL (http://192.168.x.x:8787 yoki https://...)
 *  2) "supabase" -> Mavjud Supabase RPC (sp_sync_push / sp_sync_overview)
 * Dasturchi: MuzaffarZed
 */

import { supabase } from "@/integrations/supabase/client";
import { roundMoney, roundQty } from "./accounting";
import { localDateISO } from "./format";
import {
  applySyncedCatalogFromServer,
  buildCustomerSyncKey,
  buildExpenseSyncKey,
  buildHandoverSyncKey,
  buildProductSyncKey,
  buildReturnSyncKey,
  compareProductsOrder,
  getSyncNetworkConfig,
  getSyncOutboxPayload,
  listLocalCashHandovers,
  listLocalCustomers,
  listLocalExpenses,
  listLocalPayments,
  listLocalProducts,
  listLocalReturns,
  listLocalSales,
  markSyncKeysDone,
  saveSyncNetworkConfig,
  type LocalCashHandover,
  type LocalCustomer,
  type LocalExpense,
  type LocalPayment,
  type LocalProduct,
  type LocalReturn,
  type LocalSale,
  type SyncNetworkConfig,
} from "./local-db";
import { getNativeBridge } from "./native-bridge";

export interface NetworkWorkerSummary {
  workerId: string;
  workerName: string;
  workerRole: "worker" | "boss";
  branchLabel: string;
  deviceId: string | null;
  appVersion: string | null;
  pendingCount: number;
  lastSeenAt: string | null;
  salesCount: number;
  totalSales: number;
  cashPaid: number;
  clickPaid: number;
  totalDebt: number;
  oldDebtCollected: number;
  customersVisited: number;
  allTimeSalesCount: number;
  allTimeTotal: number;
}

export interface AuthLogEntry {
  id: number;
  network_code?: string;
  actor_name: string | null;
  actor_role: string | null;
  entered_pin: string | null;
  status: string;
  created_at: string;
}

export interface SuperAdminNetworkRow {
  code: string;
  title: string;
  owner_name: string | null;
  display_pin: string | null;
  has_password: boolean;
  created_at: string;
  updated_at: string;
  workers_count: number;
  sales_count: number;
}

export interface SuperAdminOverviewPayload {
  ok: boolean;
  hasMaster?: boolean;
  error?: string;
  networks?: SuperAdminNetworkRow[];
  workers?: Array<Record<string, unknown>>;
  authLogs?: AuthLogEntry[];
}

export interface NetworkOverviewPayload {
  source: "server" | "supabase" | "local";
  serverTime: string;
  lanUrls?: string[];
  channelPin?: string | null;
  authLogs?: AuthLogEntry[];
  workers: NetworkWorkerSummary[];
  sales: Array<LocalSale & { worker_id: string; worker_name: string }>;
  payments: Array<LocalPayment & { worker_id: string; worker_name: string }>;
  expenses: LocalExpense[];
  returns: LocalReturn[];
  cashHandovers: LocalCashHandover[];
  customers: Array<LocalCustomer & { visitedByWorkers?: string[]; totalPurchased?: number; totalPaid?: number; visitsCount?: number }>;
  products: LocalProduct[];
  hourlyChart: Array<{ hour: string; total: number; count: number }>;
  productSummary: Array<{ name: string; unit: string; qty: number; sum: number }>;
  deletedProductIds?: string[];
  deletedCustomerIds?: string[];
  rolledBackSaleIds?: string[];
  deletedPaymentIds?: string[];
  deletedExpenseIds?: string[];
  deletedReturnIds?: string[];
  deletedHandoverIds?: string[];
}

export interface SyncLiveState {
  status: "disabled" | "offline" | "syncing" | "synced" | "error";
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  workerName: string;
}

let liveState: SyncLiveState = {
  status: "disabled",
  pendingCount: 0,
  lastSyncAt: null,
  lastError: null,
  workerName: "Muzaffar",
};

const listeners = new Set<() => void>();
export function subscribeNetworkSyncState(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function getNetworkSyncState(): SyncLiveState {
  return liveState;
}
function emitState(patch: Partial<SyncLiveState>) {
  liveState = { ...liveState, ...patch };
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore
    }
  });
}

function getAppVersionSafe(): string {
  try {
    return getNativeBridge()?.getVersionName?.() || "3.0.0";
  } catch {
    return "3.0.0";
  }
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshPendingStatus(): Promise<SyncLiveState> {
  try {
    const { config, pendingCount } = await getSyncOutboxPayload(false);
    const online = typeof navigator === "undefined" ? true : navigator.onLine;
    const status = !config.enabled
      ? "disabled"
      : !online
        ? "offline"
        : config.lastSyncError
          ? "error"
          : "synced";
    emitState({
      status,
      pendingCount,
      lastSyncAt: config.lastPushAt,
      lastError: config.lastSyncError,
      workerName: config.workerName,
    });
    return liveState;
  } catch {
    return liveState;
  }
}

export async function testNetworkServerConnection(cfg?: SyncNetworkConfig): Promise<{
  ok: boolean;
  message: string;
  lanUrls?: string[];
  details?: Record<string, unknown>;
}> {
  const config = cfg ?? (await getSyncNetworkConfig());
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, message: "Internet yoki Wi-Fi aloqasi yo'q (oflayn)." };
  }

  if (config.mode === "supabase") {
    let { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>
    ) => Promise<{ data: unknown; error: { message: string } | null }>)("sp_sync_overview", {
      _network_code: config.networkCode,
      _password_hash: config.channelPasswordHash ?? null,
    });
    if (error && (error.message || "").includes("Could not find the function") && !config.channelPasswordHash) {
      const retry = await (supabase.rpc as unknown as (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data: unknown; error: { message: string } | null }>)("sp_sync_overview", {
        _network_code: config.networkCode,
      });
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      const m = error.message || "";
      if (m.includes("Could not find the function") || m.includes("does not exist")) {
        return {
          ok: false,
          message:
            "Supabase bulutida hali `sp_sync_overview` SQL migratsiyasi yoqilmagan! Tayyor SQL ni nusxalab Supabase SQL Editor da 1 marta ishlating yoki Kompyuter Server URL ni tanlang.",
        };
      }
      return { ok: false, message: m };
    }
    return { ok: true, message: "Supabase Yagona Tarmoq muvaffaqiyatli ulandi!", details: data as Record<string, unknown> };
  }

  if (!config.serverUrl) {
    return { ok: false, message: "Server manzili (URL) bo'sh. Masalan http://192.168.1.50:8787 kiriting." };
  }

  const health = await fetchJsonWithTimeout(`${config.serverUrl}/api/health`, { method: "GET" }, 6000);
  await fetchJsonWithTimeout(
    `${config.serverUrl}/api/sync/register`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Network-Code": config.networkCode,
      },
      body: JSON.stringify({
        networkCode: config.networkCode,
        worker: {
          workerId: config.workerId,
          workerName: config.workerName,
          workerRole: config.workerRole,
          branchLabel: config.branchLabel,
          deviceId: config.deviceId,
          appVersion: getAppVersionSafe(),
        },
      }),
    },
    6000
  );
  return {
    ok: true,
    message: `Server ulandi! (${health.salesCount ?? 0} ta sotuv, ${health.workersCount ?? 0} ta xodim)`,
    lanUrls: [
      ...(health.tunnelUrl ? [String(health.tunnelUrl)] : []),
      ...(Array.isArray(health.lanUrls) ? health.lanUrls.map(String) : []),
    ],
    details: health,
  };
}

let inFlightPush: Promise<{ ok: boolean; pushedSales: number; pushedPayments: number; message: string }> | null = null;

export async function pushLocalChangesToNetwork(options?: {
  forceAll?: boolean;
  silent?: boolean;
}): Promise<{ ok: boolean; pushedSales: number; pushedPayments: number; message: string }> {
  if (inFlightPush) return inFlightPush;

  inFlightPush = (async () => {
    const { config, products, customers, sales, payments, expenses, returns, cashHandovers, pendingCount } =
      await getSyncOutboxPayload(Boolean(options?.forceAll));

    if (!config.enabled) {
      await refreshPendingStatus();
      return { ok: false, pushedSales: 0, pushedPayments: 0, message: "Tarmoq sinxronizatsiyasi o'chirilgan." };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      emitState({ status: "offline", pendingCount, workerName: config.workerName });
      return { ok: false, pushedSales: 0, pushedPayments: 0, message: "Internet yo'q — oflayn navbatda saqlanadi." };
    }
    if (config.mode === "server" && !config.serverUrl) {
      emitState({ status: "error", pendingCount, lastError: "Server URL kiritilmagan" });
      return { ok: false, pushedSales: 0, pushedPayments: 0, message: "Server manzili kiritilmagan." };
    }

    emitState({ status: "syncing", pendingCount, workerName: config.workerName, lastError: null });

    const workerMeta = {
      workerId: config.workerId,
      workerName: config.workerName,
      workerRole: config.workerRole,
      branchLabel: config.branchLabel,
      deviceId: config.deviceId,
      appVersion: getAppVersionSafe(),
      pendingCount,
    };

    try {
      const CHUNK = 40;
      let totalPushedSales = 0;

      const sendBatch = async (
        bProducts: LocalProduct[],
        bCustomers: LocalCustomer[],
        bSales: LocalSale[],
        bPayments: LocalPayment[],
        bExpenses: LocalExpense[],
        bReturns: LocalReturn[],
        bHandovers: LocalCashHandover[]
      ) => {
        let acceptedSales: string[] = [];
        let acceptedPayments: string[] = [];
        let extrasSupportedByCloud = true;

        if (config.mode === "supabase") {
          let { data, error } = await (supabase.rpc as unknown as (
            fn: string,
            args: Record<string, unknown>
          ) => Promise<{ data: { acceptedSales?: string[]; acceptedPayments?: string[] } | null; error: { message: string } | null }>)(
            "sp_sync_push",
            {
              _network_code: config.networkCode,
              _worker: workerMeta,
              _products: bProducts,
              _customers: bCustomers,
              _sales: bSales,
              _payments: bPayments,
              _password_hash: config.channelPasswordHash ?? null,
              _expenses: bExpenses,
              _returns: bReturns,
              _cash_handovers: bHandovers,
            }
          );
          if (error && (error.message || "").includes("Could not find the function")) {
            extrasSupportedByCloud = false;
            const retry = await (supabase.rpc as unknown as (
              fn: string,
              args: Record<string, unknown>
            ) => Promise<{ data: { acceptedSales?: string[]; acceptedPayments?: string[] } | null; error: { message: string } | null }>)(
              "sp_sync_push",
              {
                _network_code: config.networkCode,
                _worker: workerMeta,
                _products: bProducts,
                _customers: bCustomers,
                _sales: bSales,
                _payments: bPayments,
                ...(config.channelPasswordHash ? { _password_hash: config.channelPasswordHash } : {}),
              }
            );
            data = retry.data;
            error = retry.error;
          }
          if (error && (error.message || "").includes("Could not find the function") && !config.channelPasswordHash) {
            extrasSupportedByCloud = false;
            const retryLegacy = await (supabase.rpc as unknown as (
              fn: string,
              args: Record<string, unknown>
            ) => Promise<{ data: { acceptedSales?: string[]; acceptedPayments?: string[] } | null; error: { message: string } | null }>)(
              "sp_sync_push",
              {
                _network_code: config.networkCode,
                _worker: workerMeta,
                _products: bProducts,
                _customers: bCustomers,
                _sales: bSales,
                _payments: bPayments,
              }
            );
            data = retryLegacy.data;
            error = retryLegacy.error;
          }
          if (error) throw new Error(error.message);
          acceptedSales = data?.acceptedSales ?? bSales.map((s) => s.idempotency_key || s.id);
          acceptedPayments = data?.acceptedPayments ?? bPayments.map((p) => p.idempotency_key || p.id);
        } else {
          const res = await fetchJsonWithTimeout(
            `${config.serverUrl}/api/sync/push`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Network-Code": config.networkCode,
              },
              body: JSON.stringify({
                networkCode: config.networkCode,
                worker: workerMeta,
                products: bProducts,
                customers: bCustomers,
                sales: bSales,
                payments: bPayments,
                expenses: bExpenses,
                returns: bReturns,
                cashHandovers: bHandovers,
              }),
            },
            15000
          );
          acceptedSales = Array.isArray(res.acceptedSales) ? res.acceptedSales : [];
          acceptedPayments = Array.isArray(res.acceptedPayments) ? res.acceptedPayments : [];
        }

        const keysToMark: string[] = [];
        for (const p of bProducts) keysToMark.push(buildProductSyncKey(p));
        for (const c of bCustomers) keysToMark.push(buildCustomerSyncKey(c));
        for (const s of bSales) {
          const key = s.idempotency_key || s.id;
          if (acceptedSales.includes(key) || acceptedSales.length === bSales.length) {
            keysToMark.push(`sale:${key}:${s.status}:${s.deleted_at || "a"}:${s.total_sale}:${s.amount_paid}`);
            totalPushedSales += 1;
          }
        }
        for (const p of bPayments) {
          const key = p.idempotency_key || p.id;
          if (acceptedPayments.includes(key) || acceptedPayments.length === bPayments.length) {
            keysToMark.push(`pay:${key}:${p.amount}:${p.method}:${p.deleted_at || "a"}`);
          }
        }
        if (extrasSupportedByCloud) {
          for (const e of bExpenses) keysToMark.push(buildExpenseSyncKey(e));
          for (const r of bReturns) keysToMark.push(buildReturnSyncKey(r));
          for (const h of bHandovers) keysToMark.push(buildHandoverSyncKey(h));
        }
        await markSyncKeysDone(keysToMark);
      };

      const isNonRetryableDataError = (msg: string): boolean => {
        const low = (msg || "").toLowerCase();
        if (
          low.includes("failed to fetch") ||
          low.includes("network") ||
          low.includes("timeout") ||
          low.includes("abort") ||
          low.includes("parol") ||
          low.includes("could not find the function") ||
          low.includes("migratsiyasi") ||
          low.includes("topilmadi")
        ) {
          return false;
        }
        return true;
      };

      const quarantinedNotices: string[] = [];
      const markQuarantinedSingleKey = async (
        bp: LocalProduct[],
        bc: LocalCustomer[],
        bs: LocalSale[],
        bpay: LocalPayment[],
        bexp: LocalExpense[],
        bret: LocalReturn[],
        bhand: LocalCashHandover[]
      ) => {
        const keys: string[] = [];
        for (const p of bp) keys.push(buildProductSyncKey(p));
        for (const c of bc) keys.push(buildCustomerSyncKey(c));
        for (const s of bs) {
          const key = s.idempotency_key || s.id;
          keys.push(`sale:${key}:${s.status}:${s.deleted_at || "a"}:${s.total_sale}:${s.amount_paid}`);
        }
        for (const p of bpay) {
          const key = p.idempotency_key || p.id;
          keys.push(`pay:${key}:${p.amount}:${p.method}:${p.deleted_at || "a"}`);
        }
        for (const e of bexp) keys.push(buildExpenseSyncKey(e));
        for (const r of bret) keys.push(buildReturnSyncKey(r));
        for (const h of bhand) keys.push(buildHandoverSyncKey(h));
        if (keys.length > 0) await markSyncKeysDone(keys);
      };

      const pushWithSmartSplit = async (
        bp: LocalProduct[],
        bc: LocalCustomer[],
        bs: LocalSale[],
        bpay: LocalPayment[],
        bexp: LocalExpense[],
        bret: LocalReturn[],
        bhand: LocalCashHandover[],
        depth = 0
      ): Promise<void> => {
        const totalItems =
          bp.length + bc.length + bs.length + bpay.length + bexp.length + bret.length + bhand.length;
        try {
          await sendBatch(bp, bc, bs, bpay, bexp, bret, bhand);
        } catch (err) {
          const msg = (err as Error)?.message || "Noma'lum xato";
          if (!isNonRetryableDataError(msg) || totalItems <= 1 || depth >= 7) {
            if (totalItems === 1 && isNonRetryableDataError(msg)) {
              const singleLabel =
                bs[0]?.customer_name ||
                bc[0]?.name ||
                bp[0]?.name ||
                bpay[0]?.customer_name ||
                bexp[0]?.category ||
                bret[0]?.customer_name ||
                "1 ta yozuv";
              quarantinedNotices.push(`${singleLabel}: ${msg}`);
              await markQuarantinedSingleKey(bp, bc, bs, bpay, bexp, bret, bhand).catch(() => {});
              return;
            }
            throw err;
          }
          const mid = (n: number) => Math.ceil(n / 2);
          await pushWithSmartSplit(
            bp.slice(0, mid(bp.length)),
            bc.slice(0, mid(bc.length)),
            bs.slice(0, mid(bs.length)),
            bpay.slice(0, mid(bpay.length)),
            bexp.slice(0, mid(bexp.length)),
            bret.slice(0, mid(bret.length)),
            bhand.slice(0, mid(bhand.length)),
            depth + 1
          );
          await pushWithSmartSplit(
            bp.slice(mid(bp.length)),
            bc.slice(mid(bc.length)),
            bs.slice(mid(bs.length)),
            bpay.slice(mid(bpay.length)),
            bexp.slice(mid(bexp.length)),
            bret.slice(mid(bret.length)),
            bhand.slice(mid(bhand.length)),
            depth + 1
          );
        }
      };

      const maxSteps = Math.max(
        1,
        Math.ceil(products.length / CHUNK),
        Math.ceil(customers.length / CHUNK),
        Math.ceil(sales.length / CHUNK),
        Math.ceil(payments.length / CHUNK),
        Math.ceil(expenses.length / CHUNK),
        Math.ceil(returns.length / CHUNK),
        Math.ceil(cashHandovers.length / CHUNK)
      );

      for (let i = 0; i < maxSteps; i++) {
        const bp = products.slice(i * CHUNK, (i + 1) * CHUNK);
        const bc = customers.slice(i * CHUNK, (i + 1) * CHUNK);
        const bs = sales.slice(i * CHUNK, (i + 1) * CHUNK);
        const bpay = payments.slice(i * CHUNK, (i + 1) * CHUNK);
        const bexp = expenses.slice(i * CHUNK, (i + 1) * CHUNK);
        const bret = returns.slice(i * CHUNK, (i + 1) * CHUNK);
        const bhand = cashHandovers.slice(i * CHUNK, (i + 1) * CHUNK);
        if (
          i === 0 ||
          bp.length > 0 ||
          bc.length > 0 ||
          bs.length > 0 ||
          bpay.length > 0 ||
          bexp.length > 0 ||
          bret.length > 0 ||
          bhand.length > 0
        ) {
          await pushWithSmartSplit(bp, bc, bs, bpay, bexp, bret, bhand);
        }
      }

      const now = new Date().toISOString();
      const quarantineSummary =
        quarantinedNotices.length > 0
          ? `${quarantinedNotices.length} ta muammoli yozuv ajratildi: ${quarantinedNotices[0]}`
          : null;
      await saveSyncNetworkConfig({ lastPushAt: now, lastSyncError: quarantineSummary });
      const { pendingCount: rem } = await getSyncOutboxPayload(false);
      emitState({
        status: quarantineSummary ? "error" : "synced",
        pendingCount: rem,
        lastSyncAt: now,
        lastError: quarantineSummary,
        workerName: config.workerName,
      });
      return {
        ok: quarantinedNotices.length === 0,
        pushedSales: totalPushedSales,
        pushedPayments: payments.filter((p) => !p.sale_id).length,
        message: quarantineSummary || `${totalPushedSales} ta sotuv va katalog sinxronlandi.`,
      };
    } catch (e) {
      const msg = (e as Error).message || "Sinxronlashda xato";
      await saveSyncNetworkConfig({ lastSyncError: msg });
      emitState({
        status: "error",
        pendingCount,
        lastError: msg,
        workerName: config.workerName,
      });
      return { ok: false, pushedSales: 0, pushedPayments: 0, message: msg };
    }
  })().finally(() => {
    inFlightPush = null;
  });

  return inFlightPush;
}

export async function pullCatalogFromNetwork(opts?: { skipPush?: boolean }): Promise<{
  productsMerged: number;
  customersMerged: number;
  salesMerged?: number;
  paymentsMerged?: number;
}> {
  const cfg = await getSyncNetworkConfig();
  if (!cfg.enabled) throw new Error("Avval tarmoqqa ulaning");
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Katalogni tortish uchun internet/Wi-Fi kerak");
  }

  // Avval qurilmadagi yuborilmagan sotuv/to'lovlarni yuboramiz (agar veb-kirishda do'kon almashtirilmagan bo'lsa)
  if (!opts?.skipPush) {
    await pushLocalChangesToNetwork({ silent: true }).catch(() => null);
  }

  let products: Partial<LocalProduct>[] = [];
  let customers: Partial<LocalCustomer>[] = [];
  let sales: Partial<LocalSale>[] = [];
  let payments: Partial<LocalPayment>[] = [];
  let expenses: Partial<LocalExpense>[] = [];
  let returns: Partial<LocalReturn>[] = [];
  let cashHandovers: Partial<LocalCashHandover>[] = [];
  let deletedProductIds: string[] = [];
  let deletedCustomerIds: string[] = [];
  let rolledBackSaleIds: string[] = [];
  let deletedPaymentIds: string[] = [];
  let deletedExpenseIds: string[] = [];
  let deletedReturnIds: string[] = [];
  let deletedHandoverIds: string[] = [];

  if (cfg.mode === "supabase") {
    const overview = await fetchNetworkOverview({ date: "all", workerId: "all", preferServer: true });
    products = overview.products;
    customers = overview.customers;
    sales = overview.sales || [];
    payments = overview.payments || [];
    expenses = overview.expenses || [];
    returns = overview.returns || [];
    cashHandovers = overview.cashHandovers || [];
    deletedProductIds = overview.deletedProductIds || [];
    deletedCustomerIds = overview.deletedCustomerIds || [];
    rolledBackSaleIds = overview.rolledBackSaleIds || [];
    deletedPaymentIds = overview.deletedPaymentIds || [];
    deletedExpenseIds = overview.deletedExpenseIds || [];
    deletedReturnIds = overview.deletedReturnIds || [];
    deletedHandoverIds = overview.deletedHandoverIds || [];
  } else {
    const [catRes, ovRes] = await Promise.all([
      fetchJsonWithTimeout(
        `${cfg.serverUrl}/api/sync/catalog`,
        { headers: { "X-Network-Code": cfg.networkCode } },
        12000
      ),
      fetchJsonWithTimeout(
        `${cfg.serverUrl}/api/sync/overview?date=all&workerId=all`,
        { headers: { "X-Network-Code": cfg.networkCode } },
        12000
      ).catch(() => null),
    ]);
    products = Array.isArray(catRes.products) ? catRes.products : [];
    customers = Array.isArray(catRes.customers) ? catRes.customers : [];
    sales = Array.isArray(ovRes?.sales) ? ovRes.sales : [];
    payments = Array.isArray(ovRes?.payments) ? ovRes.payments : [];
    expenses = Array.isArray(ovRes?.expenses) ? ovRes.expenses : [];
    returns = Array.isArray(ovRes?.returns) ? ovRes.returns : [];
    cashHandovers = Array.isArray(ovRes?.cashHandovers) ? ovRes.cashHandovers : [];
    deletedProductIds = Array.isArray(catRes.deletedProductIds)
      ? catRes.deletedProductIds
      : Array.isArray(ovRes?.deletedProductIds)
        ? ovRes.deletedProductIds
        : [];
    deletedCustomerIds = Array.isArray(catRes.deletedCustomerIds)
      ? catRes.deletedCustomerIds
      : Array.isArray(ovRes?.deletedCustomerIds)
        ? ovRes.deletedCustomerIds
        : [];
    rolledBackSaleIds = Array.isArray(ovRes?.rolledBackSaleIds) ? ovRes.rolledBackSaleIds : [];
    deletedPaymentIds = Array.isArray(ovRes?.deletedPaymentIds) ? ovRes.deletedPaymentIds : [];
    deletedExpenseIds = Array.isArray(ovRes?.deletedExpenseIds) ? ovRes.deletedExpenseIds : [];
    deletedReturnIds = Array.isArray(ovRes?.deletedReturnIds) ? ovRes.deletedReturnIds : [];
    deletedHandoverIds = Array.isArray(ovRes?.deletedHandoverIds) ? ovRes.deletedHandoverIds : [];
  }

  const merged = await applySyncedCatalogFromServer({
    products,
    customers,
    sales,
    payments,
    expenses,
    returns,
    cashHandovers,
    deletedProductIds,
    deletedCustomerIds,
    rolledBackSaleIds,
    deletedPaymentIds,
    deletedExpenseIds,
    deletedReturnIds,
    deletedHandoverIds,
    syncCustomerBalances: true,
    onlyWorkerId: cfg.workerRole === "boss" ? null : cfg.workerId,
    onlyDeviceId: cfg.workerRole === "boss" ? null : cfg.deviceId,
  });
  await saveSyncNetworkConfig({ lastPullAt: new Date().toISOString(), lastSyncError: null });
  return merged;
}

function buildOverviewFromRecords(params: {
  source: "server" | "supabase" | "local";
  serverTime: string;
  lanUrls?: string[];
  rawWorkers: Array<Partial<NetworkWorkerSummary>>;
  rawSales: Array<LocalSale & { worker_id?: string | null; worker_name?: string | null }>;
  rawPayments: Array<LocalPayment & { worker_id?: string | null; worker_name?: string | null }>;
  rawExpenses: LocalExpense[];
  rawReturns: LocalReturn[];
  rawHandovers: LocalCashHandover[];
  rawCustomers: LocalCustomer[];
  rawProducts: LocalProduct[];
  date: string; // YYYY-MM-DD or "all"
  workerId: string; // "all" or specific workerId
}): NetworkOverviewPayload {
  const filterDate = params.date;
  const custNameMap = new Map(params.rawCustomers.map((c) => [c.id, c.name]));

  const activeWorkerNameMap = new Map<string, string>();
  for (const rw of params.rawWorkers) {
    if (rw.workerId && rw.workerName) activeWorkerNameMap.set(rw.workerId, rw.workerName);
  }

  const completedSales = params.rawSales
    .filter((s) => s.status !== "rolled_back" && !s.deleted_at)
    .map((s) => {
      const wId = s.worker_id || s.created_by || "local-owner";
      return {
        ...s,
        worker_id: wId,
        worker_name: activeWorkerNameMap.get(wId) || (s as { worker_name?: string | null }).worker_name || s.cashier_name || "Ishchi",
        customer_name: (s.customer_id ? custNameMap.get(s.customer_id) : null) || s.customer_name || "Mijoz",
      };
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  const normalizedPayments = params.rawPayments
    .filter((p) => !p.deleted_at)
    .map((p) => {
      const wId = p.worker_id || p.created_by || "local-owner";
      return {
        ...p,
        worker_id: wId,
        worker_name: activeWorkerNameMap.get(wId) || p.worker_name || "Ishchi",
        customer_name: (p.customer_id ? custNameMap.get(p.customer_id) : null) || p.customer_name || "Mijoz",
      };
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  const sameLocalDay = (iso: string) => localDateISO(iso) === filterDate;

  const dateSales = filterDate && filterDate !== "all" ? completedSales.filter((s) => sameLocalDay(s.created_at)) : completedSales;
  const datePayments =
    filterDate && filterDate !== "all" ? normalizedPayments.filter((p) => sameLocalDay(p.created_at)) : normalizedPayments;

  const wMap = new Map<string, NetworkWorkerSummary & { _visited: Set<string> }>();
  const ensureW = (wId: string, wName?: string | null) => {
    if (!wMap.has(wId)) {
      wMap.set(wId, {
        workerId: wId,
        workerName: wName || wId,
        workerRole: "worker",
        branchLabel: "Asosiy",
        deviceId: null,
        appVersion: null,
        pendingCount: 0,
        lastSeenAt: null,
        salesCount: 0,
        totalSales: 0,
        cashPaid: 0,
        clickPaid: 0,
        totalDebt: 0,
        oldDebtCollected: 0,
        customersVisited: 0,
        allTimeSalesCount: 0,
        allTimeTotal: 0,
        _visited: new Set(),
      });
    }
    return wMap.get(wId)!;
  };

  for (const rw of params.rawWorkers) {
    if (!rw.workerId) continue;
    const st = ensureW(rw.workerId, rw.workerName);
    st.workerName = rw.workerName || st.workerName;
    st.workerRole = rw.workerRole === "boss" ? "boss" : "worker";
    st.branchLabel = rw.branchLabel || st.branchLabel;
    st.deviceId = rw.deviceId ?? st.deviceId;
    st.appVersion = rw.appVersion ?? st.appVersion;
    st.pendingCount = Number(rw.pendingCount || 0);
    st.lastSeenAt = rw.lastSeenAt ?? st.lastSeenAt;
  }

  for (const s of completedSales) {
    const st = ensureW(s.worker_id, s.worker_name);
    st.allTimeSalesCount += 1;
    st.allTimeTotal = roundMoney(st.allTimeTotal + Number(s.total_sale || 0));
  }
  for (const s of dateSales) {
    const st = ensureW(s.worker_id, s.worker_name);
    st.salesCount += 1;
    st.totalSales = roundMoney(st.totalSales + Number(s.total_sale || 0));
    st.totalDebt = roundMoney(st.totalDebt + Number(s.remaining_debt || 0));
    if (s.customer_id) st._visited.add(s.customer_id);
  }
  for (const p of datePayments) {
    const st = ensureW(p.worker_id, p.worker_name);
    const amt = Number(p.amount || 0);
    if (p.method === "click") st.clickPaid = roundMoney(st.clickPaid + amt);
    else st.cashPaid = roundMoney(st.cashPaid + amt);
    if (!p.sale_id) st.oldDebtCollected = roundMoney(st.oldDebtCollected + amt);
    if (p.customer_id) st._visited.add(p.customer_id);
  }

  const workers: NetworkWorkerSummary[] = Array.from(wMap.values())
    .map(({ _visited, ...rest }) => ({ ...rest, customersVisited: _visited.size }))
    .sort((a, b) => b.totalSales - a.totalSales || a.workerName.localeCompare(b.workerName));

  const activeExpenses = params.rawExpenses.filter((e) => !e.deleted_at);
  const activeReturns = params.rawReturns.filter((r) => !r.deleted_at);
  const activeHandovers = params.rawHandovers.filter((h) => !h.deleted_at);

  const dateExpenses = filterDate && filterDate !== "all" ? activeExpenses.filter((e) => sameLocalDay(e.created_at)) : activeExpenses;
  const dateReturns = filterDate && filterDate !== "all" ? activeReturns.filter((r) => sameLocalDay(r.created_at)) : activeReturns;
  const dateHandovers = filterDate && filterDate !== "all" ? activeHandovers.filter((h) => sameLocalDay(h.created_at)) : activeHandovers;

  const scopedSales = params.workerId === "all" ? dateSales : dateSales.filter((s) => s.worker_id === params.workerId);
  const scopedPayments =
    params.workerId === "all" ? datePayments : datePayments.filter((p) => p.worker_id === params.workerId);
  const scopedExpenses =
    params.workerId === "all" ? dateExpenses : dateExpenses.filter((e) => e.worker_id === params.workerId);
  const scopedReturns =
    params.workerId === "all" ? dateReturns : dateReturns.filter((r) => r.worker_id === params.workerId);
  const scopedHandovers =
    params.workerId === "all" ? dateHandovers : dateHandovers.filter((h) => h.worker_id === params.workerId);

  const hourlyChart = Array.from({ length: 24 }, (_, hour) => ({
    hour: `${String(hour).padStart(2, "0")}:00`,
    total: 0,
    count: 0,
  }));
  for (const s of scopedSales) {
    const h = new Date(s.created_at).getHours();
    if (hourlyChart[h]) {
      hourlyChart[h].total = roundMoney(hourlyChart[h].total + Number(s.total_sale || 0));
      hourlyChart[h].count += 1;
    }
  }

  const prodAgg = new Map<string, { name: string; unit: string; qty: number; sum: number }>();
  for (const s of scopedSales) {
    for (const it of s.items ?? []) {
      const key = it.product_name || it.product_id;
      const cur = prodAgg.get(key) ?? { name: key, unit: it.unit || "dona", qty: 0, sum: 0 };
      cur.qty = roundQty(cur.qty + Number(it.quantity || 0));
      cur.sum = roundMoney(cur.sum + Number(it.total_price || 0));
      prodAgg.set(key, cur);
    }
  }

  // Compute canonical cross-worker customer balance & visitedByWorkers cleanly
  const custVisitedMap = new Map<string, Set<string>>();
  const custBalanceMap = new Map<string, number>();
  for (const c of params.rawCustomers) {
    custBalanceMap.set(c.id, roundMoney(c.opening_balance ?? 0));
  }
  for (const s of completedSales) {
    if (!s.customer_id) continue;
    if (!custVisitedMap.has(s.customer_id)) custVisitedMap.set(s.customer_id, new Set());
    custVisitedMap.get(s.customer_id)!.add(s.worker_name);
    const prevBal = custBalanceMap.get(s.customer_id) ?? 0;
    custBalanceMap.set(
      s.customer_id,
      roundMoney(prevBal + (Number(s.total_sale || 0) - Number(s.amount_paid || 0)))
    );
  }
  for (const p of normalizedPayments) {
    if (!p.customer_id || p.sale_id || p.deleted_at) continue;
    const prevBal = custBalanceMap.get(p.customer_id) ?? 0;
    custBalanceMap.set(p.customer_id, roundMoney(prevBal - Number(p.amount || 0)));
  }
  for (const r of activeReturns) {
    if (!r.customer_id || r.refund_method !== "debt_reduce") continue;
    const prevBal = custBalanceMap.get(r.customer_id) ?? 0;
    custBalanceMap.set(r.customer_id, roundMoney(prevBal - Number(r.total_return || 0)));
  }

  const customers = params.rawCustomers.map((c) => ({
    ...c,
    balance: params.source === "local" ? c.balance : (custBalanceMap.get(c.id) ?? c.balance ?? 0),
    visitedByWorkers: Array.from(custVisitedMap.get(c.id) ?? []),
  }));

  return {
    source: params.source,
    serverTime: params.serverTime,
    lanUrls: params.lanUrls,
    workers,
    sales: scopedSales,
    payments: scopedPayments,
    expenses: scopedExpenses,
    returns: scopedReturns,
    cashHandovers: scopedHandovers,
    customers,
    products: [...params.rawProducts].sort(compareProductsOrder),
    hourlyChart,
    productSummary: Array.from(prodAgg.values()).sort((a, b) => b.sum - a.sum),
  };
}

/**
 * Pure-JS SHA-256 fallback so HTTP LAN origins (where crypto.subtle is unavailable)
 * produce the EXACT same digest as HTTPS / Android WebView.
 */
function sha256HexFallback(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const bytes: number[] = [];
  for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Array<number>(64);

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        (bytes[off + i * 4] << 24) |
        (bytes[off + i * 4 + 1] << 16) |
        (bytes[off + i * 4 + 2] << 8) |
        bytes[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

export async function hashStoreSecret(secret: string): Promise<string> {
  const salted = `savdopro_store_sec_${secret.trim()}_2026`;
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(salted));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return sha256HexFallback(salted);
}

export async function checkCloudNetworkStatus(networkCode: string): Promise<{
  exists: boolean;
  hasPassword: boolean;
  code: string;
  title?: string;
  error?: string;
}> {
  const cleanCode = networkCode.trim().toLowerCase().replace(/\s+/g, "-");
  if (cleanCode.length < 3) {
    return { exists: false, hasPassword: false, code: cleanCode };
  }
  const res = await verifyOrCreateCloudNetwork({
    networkCode: cleanCode,
    password: "",
    mode: "verify",
  });
  return {
    exists: Boolean(res.exists),
    hasPassword: Boolean(res.hasPassword),
    code: res.code || cleanCode,
    title: res.title,
    error: res.error,
  };
}

export async function fetchSuperAdminOverview(params: {
  masterPassword: string;
  mode?: "inspect" | "setup" | "reset_store_pin" | "delete_store";
  targetCode?: string;
  newStorePin?: string;
}): Promise<SuperAdminOverviewPayload> {
  const cleanMaster = params.masterPassword.trim();
  if (cleanMaster.length < 4) {
    return { ok: false, error: "Glavni Admin paroli kamida 4 ta belgidan iborat bo'lsin" };
  }
  const masterHash = await hashStoreSecret(`master_${cleanMaster}`);
  const newPinHash = params.newStorePin?.trim() ? await hashStoreSecret(params.newStorePin) : null;
  try {
    const { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>
    ) => Promise<{ data: SuperAdminOverviewPayload | null; error: { message: string } | null }>)(
      "sp_super_admin_overview",
      {
        _master_hash: masterHash,
        _mode: params.mode || "inspect",
        _target_code: params.targetCode?.trim().toLowerCase() || null,
        _new_pin_hash: newPinHash,
        _new_plain_pin: params.newStorePin?.trim() || null,
      }
    );
    if (error) return { ok: false, error: error.message };
    return data ?? { ok: false, error: "Bo'sh javob" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function verifyOrCreateCloudNetwork(params: {
  networkCode: string;
  password: string;
  mode: "create" | "verify" | "set_password";
  title?: string;
  ownerName?: string;
  oldPassword?: string;
}): Promise<{
  ok: boolean;
  exists?: boolean;
  hasPassword?: boolean;
  code?: string;
  title?: string;
  owner_name?: string;
  error?: string;
}> {
  const cleanCode = params.networkCode.trim().toLowerCase().replace(/\s+/g, "-");
  if (cleanCode.length < 3) {
    return { ok: false, error: "Do'kon kodi kamida 3 ta belgidan iborat bo'lsin" };
  }
  const passwordHash = params.password.trim() ? await hashStoreSecret(params.password) : "";
  const oldPasswordHash = params.oldPassword?.trim() ? await hashStoreSecret(params.oldPassword) : null;

  try {
    let { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>
    ) => Promise<{
      data: {
        ok?: boolean;
        exists?: boolean;
        hasPassword?: boolean;
        code?: string;
        title?: string;
        owner_name?: string;
      } | null;
      error: { message: string } | null;
    }>)("sp_network_register_or_verify", {
      _network_code: cleanCode,
      _title: params.title?.trim() || null,
      _owner_name: params.ownerName?.trim() || null,
      _password_hash: passwordHash,
      _mode: params.mode,
      _old_password_hash: oldPasswordHash,
      _plain_password: params.password.trim() || null,
    });
    if (error && (error.message || "").includes("Could not find the function")) {
      const retry = await (supabase.rpc as unknown as (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{
        data: {
          ok?: boolean;
          exists?: boolean;
          hasPassword?: boolean;
          code?: string;
          title?: string;
          owner_name?: string;
        } | null;
        error: { message: string } | null;
      }>)("sp_network_register_or_verify", {
        _network_code: cleanCode,
        _title: params.title?.trim() || null,
        _owner_name: params.ownerName?.trim() || null,
        _password_hash: passwordHash,
        _mode: params.mode,
        _old_password_hash: oldPasswordHash,
      });
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      if (
        (error.message || "").includes("Could not find the function") &&
        params.mode === "verify"
      ) {
        // Fallback when 20261203020000 migration isn't applied in SQL Editor yet: verify via sp_sync_overview
        const fb = await testNetworkServerConnection({
          enabled: true,
          mode: "supabase",
          serverUrl: "",
          networkCode: cleanCode,
          workerId: "web",
          workerName: "Web",
          workerRole: "boss",
          branchLabel: "Veb",
          deviceId: "web",
          autoSync: true,
          lastPushAt: null,
          lastPullAt: null,
          lastSyncError: null,
        });
        if (fb.ok) {
          return { ok: true, exists: true, hasPassword: false, code: cleanCode, title: cleanCode };
        }
      }
      return { ok: false, error: error.message };
    }
    return {
      ok: Boolean(data?.ok),
      exists: data?.exists,
      hasPassword: data?.hasPassword,
      code: data?.code ?? cleanCode,
      title: data?.title,
      owner_name: data?.owner_name,
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function fetchNetworkOverview(opts: {
  date: string; // YYYY-MM-DD or "all"
  workerId: string;
  preferServer?: boolean;
}): Promise<NetworkOverviewPayload> {
  const cfg = await getSyncNetworkConfig();
  const online = typeof navigator === "undefined" ? true : navigator.onLine;

  if (cfg.enabled && online && opts.preferServer !== false) {
    if (cfg.mode === "supabase") {
      let { data, error } = await (supabase.rpc as unknown as (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{
        data: {
          serverTime?: string;
          channelPin?: string | null;
          authLogs?: AuthLogEntry[];
          workers?: Array<Partial<NetworkWorkerSummary>>;
          products?: LocalProduct[];
          customers?: LocalCustomer[];
          sales?: LocalSale[];
          payments?: LocalPayment[];
          expenses?: LocalExpense[];
          returns?: LocalReturn[];
          cashHandovers?: LocalCashHandover[];
          deletedProductIds?: string[];
          deletedCustomerIds?: string[];
          rolledBackSaleIds?: string[];
          deletedPaymentIds?: string[];
          deletedExpenseIds?: string[];
          deletedReturnIds?: string[];
          deletedHandoverIds?: string[];
        } | null;
        error: { message: string } | null;
      }>)("sp_sync_overview", {
        _network_code: cfg.networkCode,
        _password_hash: cfg.channelPasswordHash ?? null,
      });
      if (error && (error.message || "").includes("Could not find the function") && !cfg.channelPasswordHash) {
        const retry = await (supabase.rpc as unknown as (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{
          data: {
            serverTime?: string;
            channelPin?: string | null;
            authLogs?: AuthLogEntry[];
            workers?: Array<Partial<NetworkWorkerSummary>>;
            products?: LocalProduct[];
            customers?: LocalCustomer[];
            sales?: LocalSale[];
            payments?: LocalPayment[];
            expenses?: LocalExpense[];
            returns?: LocalReturn[];
            cashHandovers?: LocalCashHandover[];
            deletedProductIds?: string[];
            deletedCustomerIds?: string[];
            rolledBackSaleIds?: string[];
            deletedPaymentIds?: string[];
            deletedExpenseIds?: string[];
            deletedReturnIds?: string[];
            deletedHandoverIds?: string[];
          } | null;
          error: { message: string } | null;
        }>)("sp_sync_overview", { _network_code: cfg.networkCode });
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      const ov = buildOverviewFromRecords({
        source: "supabase",
        serverTime: data?.serverTime ?? new Date().toISOString(),
        rawWorkers: data?.workers ?? [],
        rawSales: data?.sales ?? [],
        rawPayments: data?.payments ?? [],
        rawExpenses: data?.expenses ?? [],
        rawReturns: data?.returns ?? [],
        rawHandovers: data?.cashHandovers ?? [],
        rawCustomers: data?.customers ?? [],
        rawProducts: data?.products ?? [],
        date: opts.date,
        workerId: opts.workerId,
      });
      return {
        ...ov,
        channelPin: data?.channelPin ?? null,
        authLogs: Array.isArray(data?.authLogs) ? data!.authLogs : [],
        deletedProductIds: Array.isArray(data?.deletedProductIds) ? data!.deletedProductIds : [],
        deletedCustomerIds: Array.isArray(data?.deletedCustomerIds) ? data!.deletedCustomerIds : [],
        rolledBackSaleIds: Array.isArray(data?.rolledBackSaleIds) ? data!.rolledBackSaleIds : [],
        deletedPaymentIds: Array.isArray(data?.deletedPaymentIds) ? data!.deletedPaymentIds : [],
        deletedExpenseIds: Array.isArray(data?.deletedExpenseIds) ? data!.deletedExpenseIds : [],
        deletedReturnIds: Array.isArray(data?.deletedReturnIds) ? data!.deletedReturnIds : [],
        deletedHandoverIds: Array.isArray(data?.deletedHandoverIds) ? data!.deletedHandoverIds : [],
      };
    }

    if (cfg.serverUrl) {
      const q = new URLSearchParams({
        date: opts.date || "all",
        workerId: opts.workerId || "all",
      });
      const res = await fetchJsonWithTimeout(
        `${cfg.serverUrl}/api/sync/overview?${q.toString()}`,
        { headers: { "X-Network-Code": cfg.networkCode } },
        10000
      );
      return {
        source: "server",
        serverTime: res.serverTime || new Date().toISOString(),
        lanUrls: Array.isArray(res.lanUrls) ? res.lanUrls : [],
        workers: Array.isArray(res.workers) ? res.workers : [],
        sales: Array.isArray(res.sales) ? res.sales : [],
        payments: Array.isArray(res.payments) ? res.payments : [],
        expenses: Array.isArray(res.expenses) ? res.expenses : [],
        returns: Array.isArray(res.returns) ? res.returns : [],
        cashHandovers: Array.isArray(res.cashHandovers) ? res.cashHandovers : [],
        customers: Array.isArray(res.customers) ? res.customers : [],
        products: Array.isArray(res.products) ? res.products : [],
        hourlyChart: Array.isArray(res.hourlyChart) ? res.hourlyChart : [],
        productSummary: Array.isArray(res.productSummary) ? res.productSummary : [],
        deletedProductIds: Array.isArray(res.deletedProductIds) ? res.deletedProductIds : [],
        deletedCustomerIds: Array.isArray(res.deletedCustomerIds) ? res.deletedCustomerIds : [],
        rolledBackSaleIds: Array.isArray(res.rolledBackSaleIds) ? res.rolledBackSaleIds : [],
        deletedPaymentIds: Array.isArray(res.deletedPaymentIds) ? res.deletedPaymentIds : [],
        deletedExpenseIds: Array.isArray(res.deletedExpenseIds) ? res.deletedExpenseIds : [],
        deletedReturnIds: Array.isArray(res.deletedReturnIds) ? res.deletedReturnIds : [],
        deletedHandoverIds: Array.isArray(res.deletedHandoverIds) ? res.deletedHandoverIds : [],
      };
    }
  }

  // Fallback seamlessly to local device DB (also lets single-device owners view Boss dashboard cleanly!)
  const [sales, payments, expenses, returns, cashHandovers, customers, products] = await Promise.all([
    listLocalSales({ includeRolledBack: false }),
    listLocalPayments(),
    listLocalExpenses(),
    listLocalReturns(),
    listLocalCashHandovers(),
    listLocalCustomers(),
    listLocalProducts(),
  ]);

  return buildOverviewFromRecords({
    source: "local",
    serverTime: new Date().toISOString(),
    rawWorkers: [
      {
        workerId: cfg.workerId,
        workerName: cfg.workerName,
        workerRole: cfg.workerRole,
        branchLabel: cfg.branchLabel,
        deviceId: cfg.deviceId,
        appVersion: getAppVersionSafe(),
        lastSeenAt: new Date().toISOString(),
      },
    ],
    rawSales: sales as unknown as LocalSale[],
    rawPayments: payments as unknown as LocalPayment[],
    rawExpenses: expenses,
    rawReturns: returns,
    rawHandovers: cashHandovers,
    rawCustomers: customers,
    rawProducts: products,
    date: opts.date,
    workerId: opts.workerId,
  });
}

let joinConsumePromise: Promise<boolean> | null = null;

export function consumeNetworkJoinUrlParams(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (joinConsumePromise) return joinConsumePromise;

  const params = new URLSearchParams(window.location.search);
  const joinServer = params.get("joinServer")?.trim();
  const joinCode = params.get("joinCode")?.trim();
  const joinRole = params.get("joinRole")?.trim();
  if (!joinServer && !joinCode) return Promise.resolve(false);

  params.delete("joinServer");
  params.delete("joinCode");
  params.delete("joinRole");
  const cleanSearch = params.toString();
  const nextUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : "") + window.location.hash;
  window.history.replaceState({}, "", nextUrl);

  joinConsumePromise = saveSyncNetworkConfig({
    enabled: true,
    mode: joinServer === "supabase" ? "supabase" : "server",
    serverUrl: joinServer && joinServer !== "supabase" ? joinServer : undefined,
    networkCode: joinCode || "savdopro-2026",
    workerRole: joinRole === "boss" ? "boss" : undefined,
  }).then(() => true);

  return joinConsumePromise;
}
