import { openDB, type IDBPDatabase } from "idb";
import { computeCustomerBalance, roundMoney, roundQty, safeNumber } from "./accounting";
import { getProductUnit, newIdempotencyKey } from "./format";

/**
 * SavdoPro — Mutlaqo Mustaqil Mahalliy Baza (Sovereign Local-First IndexedDB Engine)
 * Internet bilan ham, internetsiz ham 100% mustaqil, cheklovlarsiz va xisob-kitobda
 * mutlaq aniqlik bilan ishlaydi.
 * Dasturchi: MuzaffarZed
 */

const DB_NAME = "savdopro-local-sovereign-v1";
const DB_VERSION = 4;

export const STORES = {
  meta: "meta",
  branches: "branches",
  warehouses: "warehouses",
  products: "products",
  batches: "batches",
  overrides: "pricelist_overrides",
  customers: "customers",
  shifts: "shifts",
  sales: "sales",
  payments: "payments",
  purchases: "purchases",
  transfers: "transfers",
  damages: "damages",
  audit_logs: "audit_logs",
  customer_prices: "customer_product_prices",
  telegram_orders: "telegram_orders",
  cash_handovers: "cash_handovers",
  expenses: "expenses",
  returns: "returns",
} as const;

export interface LocalBranch {
  id: string;
  name: string;
  address: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface LocalWarehouse {
  id: string;
  name: string;
  type: "main" | "branch";
  branch_id: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface LocalProduct {
  id: string;
  name: string;
  category: string | null;
  barcode: string | null;
  unit: string | null;
  image_url?: string | null;
  sell_price: number;
  cost_price: number;
  kg_sell_price?: number | null; // Agar kg da ham sotilsa: 1 kg narxi
  kg_factor?: number | null; // 1 asosiy birlik (pachka/dona) necha kg (standart 1)
  wholesale_min_qty?: number | null; // Optom boshlanish soni (masalan 10+)
  wholesale_price?: number | null; // Optom narxi
  stock_qty: number;
  sold_qty: number;
  pinned: boolean; // ⭐ Belgilangan
  in_chart: boolean; // 📊 Grafikdagilar
  sort_order?: number; // Foydalanuvchi qo'lda qotirgan ketma-ketlik
  updated_at?: string | null;
  price_updated_at?: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface LocalBatch {
  id: string;
  product_id: string;
  warehouse_id: string;
  quantity: number;
  remaining: number;
  cost_price: number;
  created_at: string;
}

export interface LocalPricelistOverride {
  product_id: string;
  markup?: number;
  price?: number;
  updated_at: string;
}

export interface LocalCustomer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  image_url: string | null;
  branch_id: string | null;
  balance: number;
  opening_balance: number;
  external_balance_offset?: number; // Boshqa ishchilar orqali tushgan sotuv/to'lov farqi
  credit_limit: number;
  pinned?: boolean; // Tezkor tanlov uchun ⭐ qotirilgan mijoz
  debt_promise_date?: string | null; // Mijoz qarzni berish va'da sanasi (YYYY-MM-DD)
  debt_promise_note?: string | null;
  created_by?: string | null;
  worker_name?: string | null;
  created_at: string;
  updated_at?: string | null;
  deleted_at: string | null;
}

export interface SyncNetworkConfig {
  enabled: boolean;
  mode: "server" | "supabase";
  serverUrl: string;
  networkCode: string;
  channelPasswordHash?: string | null;
  workerId: string;
  workerName: string;
  workerRole: "worker" | "boss";
  branchLabel: string;
  deviceId: string;
  autoSync: boolean;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastSyncError: string | null;
}

export interface LocalShift {
  id: string;
  branch_id: string | null;
  warehouse_id: string | null;
  warehouse_name?: string | null;
  branch_name?: string | null;
  user_id: string;
  cashier_name: string;
  opening_cash: number;
  expected_cash: number | null;
  closing_cash: number | null;
  difference: number | null;
  total_sales: number;
  total_cash: number;
  total_click: number;
  total_debt: number;
  sales_count: number;
  note: string | null;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
}

export interface LocalSaleItem {
  id: string;
  product_id: string;
  product_name: string;
  category: string | null;
  unit: string;
  quantity: number;
  sell_price: number;
  cost_price: number;
  total_price: number;
  total_cost: number;
}

export interface LocalSale {
  id: string;
  branch_id: string | null;
  warehouse_id: string | null;
  customer_id: string | null;
  customer_name?: string | null;
  branch_name?: string | null;
  warehouse_name?: string | null;
  subtotal: number;
  discount_amount: number;
  total_sale: number;
  total_cost: number;
  profit: number;
  amount_paid: number;
  remaining_debt: number;
  payment_method: "cash" | "click" | "split";
  cash_paid: number;
  click_paid: number;
  status: "completed" | "rolled_back";
  created_by: string;
  cashier_name: string;
  worker_id?: string | null;
  device_id?: string | null;
  shift_id: string | null;
  note: string | null;
  items: LocalSaleItem[];
  created_at: string;
  idempotency_key: string;
  deleted_at?: string | null;
}

export interface LocalPayment {
  id: string;
  sale_id: string | null;
  customer_id: string | null;
  customer_name?: string | null;
  branch_id: string | null;
  shift_id: string | null;
  amount: number;
  method: "cash" | "click";
  note: string | null;
  created_by: string;
  worker_id?: string | null;
  worker_name?: string | null;
  device_id?: string | null;
  created_at: string;
  idempotency_key: string;
  deleted_at?: string | null;
}

export interface LocalPurchase {
  id: string;
  product_id: string;
  product_name: string;
  product_category?: string | null;
  warehouse_id: string;
  warehouse_name: string;
  batch_id: string;
  quantity: number;
  cost_price: number;
  total_cost: number;
  note: string | null;
  created_by: string;
  created_at: string;
}

export interface LocalTransfer {
  id: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  from_name: string;
  to_name: string;
  total_quantity: number;
  total_cost: number;
  note: string | null;
  items: Array<{ product_id: string; product_name: string; quantity: number; cost_price: number }>;
  created_by: string;
  created_at: string;
}

export interface LocalDamage {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  product_id: string;
  product_name: string;
  quantity: number;
  cost_price: number;
  total_cost: number;
  reason: string;
  note: string | null;
  created_by: string;
  created_at: string;
}

export interface LocalAuditLog {
  id: string;
  table_name: string;
  record_id: string | null;
  action: "INSERT" | "UPDATE" | "DELETE";
  actor_id: string | null;
  actor_name?: string | null;
  changed_at: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_fields: string[] | null;
}

export interface LocalCustomerProductPrice {
  key: string; // `${customer_id}__${product_id}` yoki `${customer_id}__${product_id}__${unit}`
  customer_id: string;
  product_id: string;
  unit?: string | null;
  sell_price: number;
  updated_at: string;
}

export interface LocalTelegramOrderItem {
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number;
  sell_price: number;
  total_price: number;
}

export interface LocalTelegramOrder {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string | null;
  telegram_chat_id: number;
  items: LocalTelegramOrderItem[];
  total_amount: number;
  delivery_date?: string | null; // YYYY-MM-DD (rejalashtirilgan yetkazish sanasi)
  delivery_slot?: string | null; // "Ertalab (08:00-12:00)" va h.k.
  note: string | null;
  status: "pending" | "accepted" | "rejected" | "cancelled";
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface LocalCashHandover {
  id: string;
  worker_id: string;
  worker_name: string;
  amount: number;
  handover_type: "cash" | "click";
  note: string | null;
  confirmed_by: string;
  created_at: string;
  deleted_at?: string | null;
  idempotency_key?: string;
}

export interface LocalExpense {
  id: string;
  scope: "company" | "personal"; // company = Ishxona budjeti (benzin/gaz/remont), personal = O'zim uchun (shaxsiy)
  category: string;
  amount: number;
  note: string | null;
  worker_id: string;
  worker_name: string;
  branch_id?: string | null;
  shift_id?: string | null;
  created_at: string;
  deleted_at?: string | null;
  idempotency_key: string;
}

export interface LocalReturnItem {
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export interface LocalReturn {
  id: string;
  customer_id: string;
  customer_name: string;
  refund_method: "debt_reduce" | "cash_refund";
  items: LocalReturnItem[];
  total_return: number;
  note: string | null;
  worker_id: string;
  worker_name: string;
  warehouse_id: string | null;
  branch_id: string | null;
  shift_id?: string | null;
  batch_ids?: string[];
  created_at: string;
  deleted_at?: string | null;
  idempotency_key: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;
let initPromise: Promise<void> | null = null;

function openLocalDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db, _oldVersion, _newVersion, transaction) {
        Object.values(STORES).forEach((storeName) => {
          if (!db.objectStoreNames.contains(storeName)) {
            const keyPath =
              storeName === STORES.meta || storeName === STORES.customer_prices
                ? "key"
                : storeName === STORES.overrides
                  ? "product_id"
                  : "id";
            db.createObjectStore(storeName, { keyPath });
          }
        });
        const ensureIdx = (storeName: string, idxName: string, keyPath: string) => {
          const st = transaction.objectStore(storeName);
          if (!st.indexNames.contains(idxName)) st.createIndex(idxName, keyPath);
        };
        ensureIdx(STORES.sales, "customer_id", "customer_id");
        ensureIdx(STORES.sales, "shift_id", "shift_id");
        ensureIdx(STORES.sales, "created_at", "created_at");
        ensureIdx(STORES.sales, "idempotency_key", "idempotency_key");
        ensureIdx(STORES.payments, "customer_id", "customer_id");
        ensureIdx(STORES.payments, "sale_id", "sale_id");
        ensureIdx(STORES.payments, "shift_id", "shift_id");
        ensureIdx(STORES.payments, "created_at", "created_at");
        ensureIdx(STORES.batches, "product_id", "product_id");
        ensureIdx(STORES.batches, "warehouse_id", "warehouse_id");
        ensureIdx(STORES.audit_logs, "changed_at", "changed_at");
        ensureIdx(STORES.telegram_orders, "status", "status");
        ensureIdx(STORES.telegram_orders, "created_at", "created_at");
        ensureIdx(STORES.cash_handovers, "worker_id", "worker_id");
        ensureIdx(STORES.cash_handovers, "created_at", "created_at");
        ensureIdx(STORES.expenses, "created_at", "created_at");
        ensureIdx(STORES.expenses, "worker_id", "worker_id");
        ensureIdx(STORES.expenses, "scope", "scope");
        ensureIdx(STORES.returns, "customer_id", "customer_id");
        ensureIdx(STORES.returns, "created_at", "created_at");
      },
    });
  }
  return dbPromise;
}

// ==================== REACTIVE LISTENERS ====================

const changeListeners = new Set<(storeName?: string) => void>();
export function subscribeLocalDB(fn: (storeName?: string) => void) {
  changeListeners.add(fn);
  return () => {
    changeListeners.delete(fn);
  };
}
function notifyChange(storeName?: string) {
  changeListeners.forEach((fn) => {
    try {
      fn(storeName);
    } catch {
      // ignore listener errors
    }
  });
}

// ==================== SEEDING & LEGACY CACHE MIGRATION ====================

async function migrateFromLegacyCache(db: IDBPDatabase) {
  try {
    const legacyReq = indexedDB.open("savdopro-offline-v2", 1);
    const legacyData = await new Promise<{
      warehouses?: Array<{ id: string; name: string; type?: string; branch_id?: string | null }>;
      customers?: Array<Record<string, unknown>>;
      stocks?: Array<{ product_id: string; name: string; category?: string | null; total: number; minCost: number; totalValue: number }>;
    }>((resolve) => {
      legacyReq.onerror = () => resolve({});
      legacyReq.onupgradeneeded = () => {
        // Store didn't exist before; don't create anything empty
        resolve({});
      };
      legacyReq.onsuccess = () => {
        const ldb = legacyReq.result;
        if (!ldb.objectStoreNames.contains("catalog-cache")) {
          ldb.close();
          resolve({});
          return;
        }
        const tx = ldb.transaction("catalog-cache", "readonly");
        const store = tx.objectStore("catalog-cache");
        const reqAll = store.getAll();
        reqAll.onsuccess = () => {
          const all = (reqAll.result || []) as Array<{ key: string; data: unknown }>;
          const out: {
            warehouses?: Array<{ id: string; name: string; type?: string; branch_id?: string | null }>;
            customers?: Array<Record<string, unknown>>;
            stocks?: Array<{ product_id: string; name: string; category?: string | null; total: number; minCost: number; totalValue: number }>;
          } = {};
          for (const entry of all) {
            if (entry.key === "warehouses" && Array.isArray(entry.data)) out.warehouses = entry.data;
            if (entry.key === "customers" && Array.isArray(entry.data)) out.customers = entry.data;
            if (entry.key.startsWith("stock_") && Array.isArray(entry.data)) {
              out.stocks = [...(out.stocks ?? []), ...entry.data];
            }
          }
          ldb.close();
          resolve(out);
        };
        reqAll.onerror = () => {
          ldb.close();
          resolve({});
        };
      };
    });

    const now = new Date().toISOString();
    if (legacyData.warehouses?.length) {
      const seenBranches = new Set<string>();
      for (const w of legacyData.warehouses) {
        const bid = w.branch_id || "default-branch";
        if (!seenBranches.has(bid)) {
          seenBranches.add(bid);
          await db.put(STORES.branches, {
            id: bid,
            name: w.name.replace(/\s*ombori$/i, "") || "Asosiy filial",
            address: null,
            created_at: now,
            deleted_at: null,
          } satisfies LocalBranch);
        }
        await db.put(STORES.warehouses, {
          id: w.id,
          name: w.name,
          type: w.type === "main" ? "main" : "branch",
          branch_id: w.branch_id ?? bid,
          created_at: now,
          deleted_at: null,
        } satisfies LocalWarehouse);
      }
    }

    if (legacyData.customers?.length) {
      for (const c of legacyData.customers) {
        if (!c.id || !c.name) continue;
        await db.put(STORES.customers, {
          id: String(c.id),
          name: String(c.name),
          phone: c.phone ? String(c.phone) : null,
          address: c.address ? String(c.address) : null,
          latitude: c.latitude != null ? Number(c.latitude) : null,
          longitude: c.longitude != null ? Number(c.longitude) : null,
          image_url: c.image_url ? String(c.image_url) : null,
          branch_id: c.branch_id ? String(c.branch_id) : null,
          balance: safeNumber(c.balance, 0),
          opening_balance: safeNumber(c.opening_balance ?? c.balance, 0),
          credit_limit: safeNumber(c.credit_limit, 0),
          created_at: c.created_at ? String(c.created_at) : now,
          deleted_at: null,
        } satisfies LocalCustomer);
      }
    }

    if (legacyData.stocks?.length) {
      const defaultWh = legacyData.warehouses?.[0]?.id || "default-warehouse";
      const markupMeta = await db.get(STORES.meta, "default_markup");
      const markup = safeNumber(markupMeta?.value, 30);
      for (const s of legacyData.stocks) {
        const existing = await db.get(STORES.products, s.product_id);
        const avgCost = s.total > 0 ? s.totalValue / s.total : s.minCost;
        const estSell = Math.round(avgCost * (1 + markup / 100));
        if (!existing) {
          await db.put(STORES.products, {
            id: s.product_id,
            name: s.name,
            category: s.category ?? null,
            barcode: null,
            unit: getProductUnit(s.name, s.category),
            sell_price: estSell,
            cost_price: Math.round(avgCost),
            stock_qty: safeNumber(s.total, 0),
            sold_qty: 0,
            pinned: false,
            in_chart: true,
            created_at: now,
            deleted_at: null,
          } satisfies LocalProduct);
        }
        if (s.total > 0) {
          await db.put(STORES.batches, {
            id: `mig-${s.product_id}-${defaultWh}`,
            product_id: s.product_id,
            warehouse_id: defaultWh,
            quantity: safeNumber(s.total, 0),
            remaining: safeNumber(s.total, 0),
            cost_price: safeNumber(avgCost, 0),
            created_at: now,
          } satisfies LocalBatch);
        }
      }
    }
  } catch {
    // Non-fatal: fresh DB works cleanly
  }
}

export async function ensureLocalDB(): Promise<IDBPDatabase> {
  const db = await openLocalDB();
  if (!initPromise) {
    initPromise = (async () => {
      const seeded = await db.get(STORES.meta, "seeded_v1");
      if (!seeded) {
        await db.put(STORES.meta, { key: "default_markup", value: 0 });
        await migrateFromLegacyCache(db);
        const whs = await db.getAll(STORES.warehouses);
        const brs = await db.getAll(STORES.branches);
        const now = new Date().toISOString();
        if (brs.length === 0) {
          await db.put(STORES.branches, {
            id: "default-branch",
            name: "Asosiy do'kon",
            address: null,
            created_at: now,
            deleted_at: null,
          } satisfies LocalBranch);
        }
        if (whs.length === 0) {
          await db.put(STORES.warehouses, {
            id: "default-warehouse",
            name: "Asosiy ombor",
            type: "branch",
            branch_id: brs[0]?.id ?? "default-branch",
            created_at: now,
            deleted_at: null,
          } satisfies LocalWarehouse);
        }
        await db.put(STORES.meta, { key: "seeded_v1", value: true, at: now });
      }
    })();
  }
  await initPromise;
  return db;
}

// ==================== META HELPERS ====================

export async function getLocalMeta<T = unknown>(key: string): Promise<T | undefined> {
  const db = await ensureLocalDB();
  const row = await db.get(STORES.meta, key);
  return row?.value as T | undefined;
}

export async function setLocalMeta(key: string, value: unknown): Promise<void> {
  const db = await ensureLocalDB();
  await db.put(STORES.meta, { key, value, updated_at: new Date().toISOString() });
  notifyChange(STORES.meta);
}

function stableShortId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function buildDefaultSyncConfig(preserveLegacyStore = false): SyncNetworkConfig {
  const devId =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("savdopro_device_id") ||
        (() => {
          const id = stableShortId("dev");
          try {
            localStorage.setItem("savdopro_device_id", id);
          } catch {
            // ignore
          }
          return id;
        })()
      : stableShortId("dev");

  return {
    enabled: preserveLegacyStore,
    mode: "supabase",
    serverUrl: "",
    networkCode: preserveLegacyStore ? "savdopro-2026" : "",
    channelPasswordHash: null,
    workerId: devId.replace("dev_", "w_"),
    workerName: preserveLegacyStore ? "Muzaffar" : `Sotuvchi-${devId.slice(-4)}`,
    workerRole: "worker",
    branchLabel: "Asosiy",
    deviceId: devId,
    autoSync: true,
    lastPushAt: null,
    lastPullAt: null,
    lastSyncError: null,
  };
}

async function readSyncConfigInternal(db: IDBPDatabase): Promise<SyncNetworkConfig> {
  const row = await db.get(STORES.meta, "sync_config");
  if (!row?.value || typeof row.value !== "object") {
    // Har qanday yangi qurilma sukut bo'yicha 0-kanalda (Mustaqil / Oflayn) ochiladi —
    // 2 kishining savdosi tasodifan bitta umumiy kanalga aralashib ketmaydi.
    return buildDefaultSyncConfig(false);
  }
  const defaults = buildDefaultSyncConfig(false);
  const saved = row.value as Partial<SyncNetworkConfig>;
  return {
    ...defaults,
    ...saved,
    networkCode: saved.networkCode !== undefined ? String(saved.networkCode).trim() : defaults.networkCode,
    channelPasswordHash: saved.channelPasswordHash ?? null,
    workerId: saved.workerId?.trim() || defaults.workerId,
    workerName: saved.workerName?.trim() || defaults.workerName,
    deviceId: saved.deviceId?.trim() || defaults.deviceId,
  };
}

export async function getSyncNetworkConfig(): Promise<SyncNetworkConfig> {
  const db = await ensureLocalDB();
  return readSyncConfigInternal(db);
}

export async function saveSyncNetworkConfig(
  patch: Partial<SyncNetworkConfig>
): Promise<SyncNetworkConfig> {
  const db = await ensureLocalDB();
  const prev = await readSyncConfigInternal(db);
  const nextEnabled = patch.enabled !== undefined ? patch.enabled : prev.enabled;
  const rawCode = (patch.networkCode !== undefined ? patch.networkCode : prev.networkCode).trim().toLowerCase();
  const codeChanged = prev.networkCode !== rawCode;
  const nextSecret =
    patch.channelPasswordHash !== undefined
      ? patch.channelPasswordHash
      : codeChanged
        ? null
        : prev.channelPasswordHash ?? null;
  const next: SyncNetworkConfig = {
    ...prev,
    ...patch,
    enabled: nextEnabled,
    serverUrl: (patch.serverUrl !== undefined ? patch.serverUrl : prev.serverUrl).trim().replace(/\/+$/, ""),
    networkCode: rawCode,
    channelPasswordHash: nextSecret,
    workerName: (patch.workerName !== undefined ? patch.workerName : prev.workerName).trim() || prev.workerName,
    workerId: (patch.workerId !== undefined ? patch.workerId : prev.workerId).trim() || prev.workerId,
    branchLabel: (patch.branchLabel !== undefined ? patch.branchLabel : prev.branchLabel).trim() || "Asosiy",
  };
  await db.put(STORES.meta, {
    key: "sync_config",
    value: next,
    updated_at: new Date().toISOString(),
  });
  if (prev.networkCode !== next.networkCode) {
    // Do'kon kodi o'zgarganda yangi do'kon uchun sinxron xaritani tozalaymiz
    await db.put(STORES.meta, {
      key: "synced_keys_v1",
      value: {},
      updated_at: new Date().toISOString(),
    });
  }
  const identityChanged =
    prev.workerName !== next.workerName ||
    prev.workerRole !== next.workerRole ||
    prev.workerId !== next.workerId ||
    prev.branchLabel !== next.branchLabel ||
    prev.enabled !== next.enabled;
  notifyChange(identityChanged ? STORES.meta : "sync_meta");
  return next;
}

// ==================== AUDIT HELPER ====================

function sanitizeAuditSnapshot(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return null;
  const copy: Record<string, unknown> = { ...data };
  if (typeof copy.image_url === "string" && copy.image_url.length > 200) {
    copy.image_url = "[image-omitted]";
  }
  return copy;
}

async function logAudit(
  db: IDBPDatabase,
  table_name: string,
  record_id: string | null,
  action: "INSERT" | "UPDATE" | "DELETE",
  old_data: Record<string, unknown> | null,
  new_data: Record<string, unknown> | null,
  actor_id = "local-owner",
  actor_name = "Muzaffar"
) {
  const cleanOld = sanitizeAuditSnapshot(old_data);
  const cleanNew = sanitizeAuditSnapshot(new_data);
  const changed_fields =
    cleanOld && cleanNew
      ? Object.keys(cleanNew).filter((k) => JSON.stringify(cleanOld[k]) !== JSON.stringify(cleanNew[k]))
      : cleanNew
        ? Object.keys(cleanNew)
        : null;
  await db.put(STORES.audit_logs, {
    id: newIdempotencyKey(),
    table_name,
    record_id,
    action,
    actor_id,
    actor_name,
    changed_at: new Date().toISOString(),
    old_data: cleanOld,
    new_data: cleanNew,
    changed_fields,
  } satisfies LocalAuditLog);

  // Keep audit log bounded so long-running APKs never bloat IndexedDB
  try {
    const count = await db.count(STORES.audit_logs);
    if (count > 750) {
      const tx = db.transaction(STORES.audit_logs, "readwrite");
      const idx = tx.store.indexNames.contains("changed_at") ? tx.store.index("changed_at") : tx.store;
      let toDelete = count - 600;
      let cursor = await idx.openCursor();
      while (cursor && toDelete > 0) {
        await cursor.delete();
        toDelete -= 1;
        cursor = await cursor.continue();
      }
      await tx.done;
    }
  } catch {
    // non-fatal pruning failure
  }
}

// ==================== BRANCHES & WAREHOUSES ====================

export async function listLocalBranches(): Promise<LocalBranch[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.branches)) as LocalBranch[];
  return all.filter((b) => !b.deleted_at).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function createLocalBranch(name: string, address?: string | null): Promise<LocalBranch> {
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  const branch: LocalBranch = {
    id: newIdempotencyKey(),
    name: name.trim(),
    address: address?.trim() || null,
    created_at: now,
    deleted_at: null,
  };
  await db.put(STORES.branches, branch);
  const warehouse: LocalWarehouse = {
    id: newIdempotencyKey(),
    name: `${branch.name} ombori`,
    type: "branch",
    branch_id: branch.id,
    created_at: now,
    deleted_at: null,
  };
  await db.put(STORES.warehouses, warehouse);
  await logAudit(db, "branches", branch.id, "INSERT", null, branch as unknown as Record<string, unknown>);
  notifyChange(STORES.branches);
  notifyChange(STORES.warehouses);
  return branch;
}

export async function updateLocalBranch(id: string, name: string, address?: string | null): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.branches, id)) as LocalBranch | undefined;
  if (!prev) throw new Error("Filial topilmadi");
  const next: LocalBranch = { ...prev, name: name.trim(), address: address?.trim() || null };
  await db.put(STORES.branches, next);
  await logAudit(db, "branches", id, "UPDATE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.branches);
}

export async function deleteLocalBranch(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.branches, id)) as LocalBranch | undefined;
  if (!prev) return;
  const now = new Date().toISOString();
  const next = { ...prev, deleted_at: now };
  await db.put(STORES.branches, next);

  // Soft-delete warehouses belonging to this branch so no orphaned warehouses linger
  const allWhs = (await db.getAll(STORES.warehouses)) as LocalWarehouse[];
  let whDeleted = false;
  for (const w of allWhs) {
    if (w.branch_id === id && !w.deleted_at) {
      await db.put(STORES.warehouses, { ...w, deleted_at: now });
      whDeleted = true;
    }
  }
  await logAudit(db, "branches", id, "DELETE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.branches);
  if (whDeleted) notifyChange(STORES.warehouses);
}

export async function listLocalWarehouses(): Promise<LocalWarehouse[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.warehouses)) as LocalWarehouse[];
  const branches = await listLocalBranches();
  const bMap = new Map(branches.map((b) => [b.id, b.name]));
  return all
    .filter((w) => !w.deleted_at)
    .map((w) => ({
      ...w,
      branches: w.branch_id ? { name: bMap.get(w.branch_id) ?? "—" } : null,
    }))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "branch" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

export async function createLocalWarehouse(name: string, type: "main" | "branch", branchId: string | null): Promise<LocalWarehouse> {
  const db = await ensureLocalDB();
  const w: LocalWarehouse = {
    id: newIdempotencyKey(),
    name: name.trim(),
    type,
    branch_id: type === "branch" ? branchId : null,
    created_at: new Date().toISOString(),
    deleted_at: null,
  };
  await db.put(STORES.warehouses, w);
  notifyChange(STORES.warehouses);
  return w;
}

export async function deleteLocalWarehouse(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.warehouses, id)) as LocalWarehouse | undefined;
  if (!prev) return;
  await db.put(STORES.warehouses, { ...prev, deleted_at: new Date().toISOString() });
  notifyChange(STORES.warehouses);
}

// ==================== PRICELIST & PRODUCTS ====================

export async function getLocalPricelist(): Promise<{ defaultMarkup: number; overrides: Record<string, { markup?: number; price?: number }> }> {
  const db = await ensureLocalDB();
  const mRow = await db.get(STORES.meta, "default_markup");
  const defaultMarkup = safeNumber(mRow?.value, 0);
  const ovs = (await db.getAll(STORES.overrides)) as LocalPricelistOverride[];
  const overrides: Record<string, { markup?: number; price?: number }> = {};
  for (const o of ovs) {
    overrides[o.product_id] = { markup: o.markup, price: o.price };
  }
  return { defaultMarkup, overrides };
}

export async function setLocalDefaultMarkup(markup: number): Promise<void> {
  await setLocalMeta("default_markup", safeNumber(markup, 0));
  notifyChange(STORES.overrides);
}

export async function upsertLocalOverride(productId: string, ov: { markup?: number; price?: number }): Promise<void> {
  const db = await ensureLocalDB();
  const entry: LocalPricelistOverride = {
    product_id: productId,
    markup: ov.markup,
    price: ov.price,
    updated_at: new Date().toISOString(),
  };
  await db.put(STORES.overrides, entry);
  // Sync universal sell_price on product directly too if explicit price given
  if (ov.price !== undefined) {
    const prod = (await db.get(STORES.products, productId)) as LocalProduct | undefined;
    if (prod) {
      await db.put(STORES.products, {
        ...prod,
        sell_price: roundMoney(ov.price),
        updated_at: entry.updated_at,
        price_updated_at: entry.updated_at,
      });
      notifyChange(STORES.products);
    }
  }
  notifyChange(STORES.overrides);
}

export async function deleteLocalOverride(productId: string): Promise<void> {
  const db = await ensureLocalDB();
  await db.delete(STORES.overrides, productId);
  notifyChange(STORES.overrides);
}

export async function deleteAllLocalOverrides(): Promise<void> {
  const db = await ensureLocalDB();
  await db.clear(STORES.overrides);
  notifyChange(STORES.overrides);
}

/**
 * Mahsulotlarning qo'lda qotirilgan ketma-ketligi.
 * Sotuv soni (sold_qty) ortgani bilan joyi aslo o'zgarib ketmaydi!
 */
export function compareProductsOrder(
  a: { pinned?: boolean; sort_order?: number; created_at?: string; name: string },
  b: { pinned?: boolean; sort_order?: number; created_at?: string; name: string }
): number {
  const aHas = typeof a.sort_order === "number" && Number.isFinite(a.sort_order);
  const bHas = typeof b.sort_order === "number" && Number.isFinite(b.sort_order);
  if (aHas && bHas && a.sort_order !== b.sort_order) {
    return a.sort_order! - b.sort_order!;
  }
  if (aHas !== bHas) return aHas ? -1 : 1;
  if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
  const cmpName = a.name.localeCompare(b.name, "uz", { numeric: true });
  if (cmpName !== 0) return cmpName;
  return (a.created_at ?? "").localeCompare(b.created_at ?? "");
}

export async function listLocalProducts(): Promise<LocalProduct[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.products)) as LocalProduct[];
  return all.filter((p) => !p.deleted_at).sort(compareProductsOrder);
}

export async function createLocalProduct(input: {
  name: string;
  category?: string | null;
  barcode?: string | null;
  unit?: string | null;
  image_url?: string | null;
  sell_price?: number;
  cost_price?: number;
  kg_sell_price?: number | null;
  kg_factor?: number | null;
  wholesale_min_qty?: number | null;
  wholesale_price?: number | null;
  pinned?: boolean;
  in_chart?: boolean;
  sort_order?: number;
  initial_stock?: number;
  warehouse_id?: string;
}): Promise<LocalProduct> {
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  const name = input.name.trim();
  if (!name) throw new Error("Mahsulot nomi bo'sh bo'lmasligi kerak");

  const existing = (await db.getAll(STORES.products)) as LocalProduct[];
  const maxOrder = existing.reduce(
    (mx, p) => (typeof p.sort_order === "number" && p.sort_order > mx ? p.sort_order : mx),
    existing.filter((p) => !p.deleted_at).length
  );

  const sellPrice = Math.max(0, roundMoney(input.sell_price ?? 0));
  const costPrice = Math.max(0, roundMoney(input.cost_price ?? 0));
  const initialStock = safeNumber(input.initial_stock, 0);

  const prod: LocalProduct = {
    id: newIdempotencyKey(),
    name,
    category: input.category?.trim() || null,
    barcode: input.barcode?.trim() || null,
    unit: input.unit?.trim() || getProductUnit(name, input.category),
    image_url: input.image_url ?? null,
    sell_price: sellPrice,
    cost_price: costPrice,
    kg_sell_price: input.kg_sell_price && input.kg_sell_price > 0 ? roundMoney(input.kg_sell_price) : null,
    kg_factor: input.kg_factor && input.kg_factor > 0 ? roundQty(input.kg_factor) : null,
    wholesale_min_qty: input.wholesale_min_qty && input.wholesale_min_qty > 0 ? roundQty(input.wholesale_min_qty) : null,
    wholesale_price: input.wholesale_price && input.wholesale_price > 0 ? roundMoney(input.wholesale_price) : null,
    stock_qty: initialStock,
    sold_qty: 0,
    pinned: input.pinned ?? true, // New user-created products default pinned for quick access
    in_chart: input.in_chart ?? true,
    sort_order: typeof input.sort_order === "number" ? input.sort_order : maxOrder + 1,
    updated_at: now,
    price_updated_at: now,
    created_at: now,
    deleted_at: null,
  };
  await db.put(STORES.products, prod);
  if (sellPrice >= 0) {
    await db.put(STORES.overrides, {
      product_id: prod.id,
      price: sellPrice,
      updated_at: now,
    } satisfies LocalPricelistOverride);
  }
  if (initialStock > 0) {
    const whs = await listLocalWarehouses();
    const whId = input.warehouse_id || whs[0]?.id || "default-warehouse";
    await db.put(STORES.batches, {
      id: newIdempotencyKey(),
      product_id: prod.id,
      warehouse_id: whId,
      quantity: initialStock,
      remaining: initialStock,
      cost_price: costPrice,
      created_at: now,
    } satisfies LocalBatch);
  }
  await logAudit(db, "products", prod.id, "INSERT", null, prod as unknown as Record<string, unknown>);
  notifyChange(STORES.products);
  notifyChange(STORES.overrides);
  return prod;
}

async function zeroProductRemainingBatches(
  db: IDBPDatabase,
  productId: string,
  warehouseId?: string,
  preloadedBatches?: LocalBatch[]
): Promise<void> {
  const allBatches = preloadedBatches ?? ((await db.getAllFromIndex(STORES.batches, "product_id", productId).catch(() => db.getAll(STORES.batches))) as LocalBatch[]);
  for (const b of allBatches) {
    if (b.product_id === productId && (!warehouseId || b.warehouse_id === warehouseId) && b.remaining > 0) {
      b.remaining = 0;
      await db.put(STORES.batches, b);
    }
  }
}

export async function updateLocalProduct(
  id: string,
  patch: Partial<Omit<LocalProduct, "id" | "created_at">>
): Promise<LocalProduct> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.products, id)) as LocalProduct | undefined;
  if (!prev) throw new Error("Mahsulot topilmadi");
  const now = new Date().toISOString();
  const nextStock =
    patch.stock_qty !== undefined ? roundQty(Math.max(0, safeNumber(patch.stock_qty, 0))) : prev.stock_qty;
  const next: LocalProduct = {
    ...prev,
    ...patch,
    name: patch.name !== undefined ? patch.name.trim() : prev.name,
    category: patch.category !== undefined ? (patch.category?.trim() || null) : prev.category,
    barcode: patch.barcode !== undefined ? (patch.barcode?.trim() || null) : prev.barcode,
    unit: patch.unit !== undefined ? (patch.unit?.trim() || null) : prev.unit,
    sell_price: patch.sell_price !== undefined ? Math.max(0, roundMoney(patch.sell_price)) : prev.sell_price,
    cost_price: patch.cost_price !== undefined ? Math.max(0, roundMoney(patch.cost_price)) : prev.cost_price,
    stock_qty: nextStock,
    updated_at: now,
    price_updated_at: patch.sell_price !== undefined ? now : prev.price_updated_at,
  };
  await db.put(STORES.products, next);
  if (patch.stock_qty !== undefined) {
    await zeroProductRemainingBatches(db, id);
    notifyChange(STORES.batches);
  }
  if (patch.sell_price !== undefined) {
    await db.put(STORES.overrides, {
      product_id: id,
      price: next.sell_price,
      updated_at: new Date().toISOString(),
    } satisfies LocalPricelistOverride);
    notifyChange(STORES.overrides);
  }
  await logAudit(db, "products", id, "UPDATE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.products);
  return next;
}

export async function deleteLocalProduct(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.products, id)) as LocalProduct | undefined;
  if (!prev) return;
  const next: LocalProduct = { ...prev, deleted_at: new Date().toISOString() };
  await db.put(STORES.products, next);
  await logAudit(db, "products", id, "DELETE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.products);
}

/**
 * Mahsulotlar ketma-ketligini doimiy qotirish (Reorder) —
 * mavjud sotuvlar, mijozlar va narxlarga mutlaqo tegmasdan tartib raqamini yozadi.
 */
export async function reorderLocalProducts(orderedIds: string[]): Promise<void> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.products)) as LocalProduct[];
  const byId = new Map(all.filter((p) => !p.deleted_at).map((p) => [p.id, p]));
  const finalIds: string[] = [];
  const seen = new Set<string>();

  for (const id of orderedIds) {
    if (byId.has(id) && !seen.has(id)) {
      seen.add(id);
      finalIds.push(id);
    }
  }
  const leftovers = Array.from(byId.values())
    .filter((p) => !seen.has(p.id))
    .sort(compareProductsOrder);
  for (const p of leftovers) {
    finalIds.push(p.id);
  }

  const now = new Date().toISOString();
  for (let i = 0; i < finalIds.length; i++) {
    const prod = byId.get(finalIds[i]);
    if (!prod) continue;
    const nextOrder = i + 1;
    if (prod.sort_order !== nextOrder) {
      await db.put(STORES.products, { ...prod, sort_order: nextOrder, updated_at: now });
    }
  }

  await logAudit(db, "products", null, "UPDATE", null, {
    reordered_count: finalIds.length,
    order_preview: finalIds.slice(0, 10),
  });
  notifyChange(STORES.products);
}

/**
 * Ko'p mahsulotlar narxi va qo'lda astatkasini bitta jadvaldan tezkor yangilash (Batch Price + Stock Update).
 */
export async function batchUpdateLocalPrices(
  updates: Array<{ id: string; sell_price: number; cost_price?: number; stock_qty?: number }>
): Promise<number> {
  if (!updates.length) return 0;
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  let updatedCount = 0;
  let stockChanged = false;
  const needsBatchScan = updates.some((u) => u.stock_qty !== undefined);
  const cachedBatches = needsBatchScan ? ((await db.getAll(STORES.batches)) as LocalBatch[]) : undefined;

  for (const u of updates) {
    const prev = (await db.get(STORES.products, u.id)) as LocalProduct | undefined;
    if (!prev || prev.deleted_at) continue;
    const nextSell = Math.max(0, roundMoney(u.sell_price));
    const nextCost =
      u.cost_price !== undefined ? Math.max(0, roundMoney(u.cost_price)) : prev.cost_price;
    const nextStock =
      u.stock_qty !== undefined ? roundQty(Math.max(0, safeNumber(u.stock_qty, 0))) : prev.stock_qty;

    if (prev.sell_price === nextSell && prev.cost_price === nextCost && prev.stock_qty === nextStock) {
      continue;
    }
    await db.put(STORES.products, {
      ...prev,
      sell_price: nextSell,
      cost_price: nextCost,
      stock_qty: nextStock,
      updated_at: now,
      price_updated_at: prev.sell_price !== nextSell ? now : prev.price_updated_at,
    });
    if (prev.sell_price !== nextSell) {
      await db.put(STORES.overrides, {
        product_id: prev.id,
        price: nextSell,
        updated_at: now,
      } satisfies LocalPricelistOverride);
    }
    if (u.stock_qty !== undefined && prev.stock_qty !== nextStock) {
      await zeroProductRemainingBatches(db, prev.id, undefined, cachedBatches);
      stockChanged = true;
    }
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    await logAudit(db, "products", null, "UPDATE", null, {
      batch_price_updates: updatedCount,
    });
    notifyChange(STORES.products);
    notifyChange(STORES.overrides);
    if (stockChanged) notifyChange(STORES.batches);
  }
  return updatedCount;
}

/**
 * Qo'lda kiritilgan mahsulot qoldiqlarini (Astatka) tezkor saqlash.
 */
export async function batchUpdateLocalStock(
  updates: Array<{ id: string; stock_qty: number }>,
  warehouseId?: string
): Promise<number> {
  if (!updates.length) return 0;
  const db = await ensureLocalDB();
  const cachedBatches = (await db.getAll(STORES.batches)) as LocalBatch[];
  let updatedCount = 0;

  for (const u of updates) {
    const prev = (await db.get(STORES.products, u.id)) as LocalProduct | undefined;
    if (!prev || prev.deleted_at) continue;
    const nextStock = roundQty(Math.max(0, safeNumber(u.stock_qty, 0)));
    await zeroProductRemainingBatches(db, prev.id, warehouseId, cachedBatches);
    if (warehouseId) {
      if (nextStock > 0) {
        await db.put(STORES.batches, {
          id: newIdempotencyKey(),
          product_id: prev.id,
          warehouse_id: warehouseId,
          quantity: nextStock,
          remaining: nextStock,
          cost_price: prev.cost_price,
          created_at: new Date().toISOString(),
        } satisfies LocalBatch);
      }
      // Keep global stock_qty coherent across warehouses
      const totalAllWh = cachedBatches
        .filter((b) => b.product_id === prev.id)
        .reduce((s, b) => s + Math.max(0, b.remaining), 0) + nextStock;
      await db.put(STORES.products, {
        ...prev,
        stock_qty: roundQty(totalAllWh),
      });
    } else {
      await db.put(STORES.products, {
        ...prev,
        stock_qty: nextStock,
      });
    }
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    await logAudit(db, "products", null, "UPDATE", null, {
      batch_stock_updates: updatedCount,
      warehouse_id: warehouseId ?? "all",
    });
    notifyChange(STORES.products);
    notifyChange(STORES.batches);
  }
  return updatedCount;
}

/**
 * Mijozning eng oxirgi muvaffaqiyatli zakazini olish ("O'tgan safargi zakazni 1 bosishda takrorlash" uchun).
 */
export async function getCustomerLastSale(customerId: string): Promise<LocalSale | null> {
  if (!customerId || customerId === "walkin") return null;
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.sales)) as LocalSale[];
  const matching = all
    .filter((s) => s.customer_id === customerId && s.status === "completed" && s.items.length > 0)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return matching[0] ?? null;
}

/**
 * Returns ALL active products for POS — NEVER hides products with 0 stock!
 * Shows true FIFO batch totals where batches exist, plus unlimited custom selling prices.
 */
export async function getPOSCatalog(warehouseId?: string): Promise<
  Array<{
    product_id: string;
    name: string;
    category: string | null;
    barcode: string | null;
    unit: string | null;
    image_url?: string | null;
    total: number;
    sold_qty: number;
    minCost: number;
    totalValue: number;
    sell_price: number;
    kg_sell_price?: number | null;
    kg_factor?: number | null;
    wholesale_min_qty?: number | null;
    wholesale_price?: number | null;
    pinned: boolean;
    in_chart: boolean;
    sort_order?: number;
    created_at?: string;
  }>
> {
  const db = await ensureLocalDB();
  const [products, batches, pricelist] = await Promise.all([
    listLocalProducts(),
    db.getAll(STORES.batches) as Promise<LocalBatch[]>,
    getLocalPricelist(),
  ]);

  const whBatches = warehouseId ? batches.filter((b) => b.warehouse_id === warehouseId) : batches;
  const anyWhHasBatch = new Set<string>();
  for (const b of batches) anyWhHasBatch.add(b.product_id);
  const batchMap = new Map<string, { total: number; totalValue: number; minCost: number }>();
  for (const b of whBatches) {
    if (b.remaining <= 0) continue;
    const ex = batchMap.get(b.product_id);
    if (ex) {
      ex.total += b.remaining;
      ex.totalValue += b.remaining * b.cost_price;
    } else {
      batchMap.set(b.product_id, {
        total: b.remaining,
        totalValue: b.remaining * b.cost_price,
        minCost: b.cost_price,
      });
    }
  }

  return products.map((p) => {
    const bm = batchMap.get(p.id);
    const total = bm ? bm.total : warehouseId && anyWhHasBatch.has(p.id) ? 0 : p.stock_qty;
    const minCost = bm ? bm.minCost : p.cost_price;
    const totalValue = bm ? bm.totalValue : total > 0 ? total * p.cost_price : 0;
    const ov = pricelist.overrides[p.id];
    const sellPrice =
      ov?.price !== undefined
        ? roundMoney(ov.price)
        : p.sell_price > 0
          ? p.sell_price
          : Math.round((bm && bm.total > 0 ? bm.totalValue / bm.total : minCost) * (1 + (ov?.markup ?? pricelist.defaultMarkup) / 100));

    return {
      product_id: p.id,
      name: p.name,
      category: p.category,
      barcode: p.barcode,
      unit: p.unit,
      image_url: p.image_url ?? null,
      total,
      sold_qty: p.sold_qty ?? 0,
      minCost,
      totalValue,
      sell_price: sellPrice,
      kg_sell_price: p.kg_sell_price ?? null,
      kg_factor: p.kg_factor ?? null,
      wholesale_min_qty: p.wholesale_min_qty ?? null,
      wholesale_price: p.wholesale_price ?? null,
      pinned: !!p.pinned,
      in_chart: p.in_chart ?? true,
      sort_order: p.sort_order,
      created_at: p.created_at,
    };
  });
}

export async function listLocalBatches(warehouseId?: string) {
  const db = await ensureLocalDB();
  const [batches, products, warehouses] = await Promise.all([
    db.getAll(STORES.batches) as Promise<LocalBatch[]>,
    listLocalProducts(),
    listLocalWarehouses(),
  ]);
  const pMap = new Map(products.map((p) => [p.id, p]));
  const wMap = new Map(warehouses.map((w) => [w.id, w]));
  return batches
    .filter((b) => b.remaining > 0 && (!warehouseId || warehouseId === "all" || b.warehouse_id === warehouseId))
    .map((b) => {
      const pr = pMap.get(b.product_id);
      const wh = wMap.get(b.warehouse_id);
      return {
        ...b,
        products: pr ? { name: pr.name, category: pr.category, unit: pr.unit } : null,
        warehouses: wh ? { name: wh.name } : null,
      };
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// ==================== CUSTOMER PRODUCT LAST PRICES ====================

export async function getCustomerLastPrice(customerId: string, productId: string): Promise<number | null> {
  if (!customerId || customerId === "walkin" || !productId) return null;
  const db = await ensureLocalDB();
  const row = (await db.get(STORES.customer_prices, `${customerId}__${productId}`)) as LocalCustomerProductPrice | undefined;
  return row ? row.sell_price : null;
}

export async function getAllCustomerLastPrices(customerId: string): Promise<Record<string, number>> {
  if (!customerId || customerId === "walkin") return {};
  const db = await ensureLocalDB();
  const [all, products] = await Promise.all([
    db.getAll(STORES.customer_prices) as Promise<LocalCustomerProductPrice[]>,
    db.getAll(STORES.products) as Promise<LocalProduct[]>,
  ]);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const out: Record<string, number> = {};
  for (const r of all) {
    if (r.customer_id !== customerId) continue;
    const prod = prodById.get(r.product_id);
    // Agar mahsulotning asosiy narxi mijozga oxirgi sotuvdan KEYIN yangilangan bo'lsa,
    // eski mijoz narxi yangi umumiy narxni qaytarib yubormasligi uchun tashlab ketiladi!
    if (prod?.price_updated_at && (!r.updated_at || prod.price_updated_at > r.updated_at)) {
      continue;
    }
    if (r.unit) {
      out[`${r.product_id}::${r.unit}`] = r.sell_price;
    }
    const baseUnit = prod ? getProductUnit(prod.name, prod.category, prod.unit) : null;
    if (!r.unit || (baseUnit && r.unit === baseUnit)) {
      out[r.product_id] = r.sell_price;
    }
  }
  return out;
}

export async function listCustomerCustomPrices(customerId?: string): Promise<LocalCustomerProductPrice[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.customer_prices)) as LocalCustomerProductPrice[];
  return customerId ? all.filter((r) => r.customer_id === customerId) : all;
}

export async function setCustomerCustomPrice(
  customerId: string,
  productId: string,
  sellPrice: number,
  unit?: string | null
): Promise<LocalCustomerProductPrice> {
  if (!customerId || !productId) throw new Error("Mijoz va mahsulot tanlanishi shart");
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  const cleanUnit = unit?.trim() || null;
  const key = cleanUnit ? `${customerId}__${productId}__${cleanUnit}` : `${customerId}__${productId}`;
  const rec: LocalCustomerProductPrice = {
    key,
    customer_id: customerId,
    product_id: productId,
    unit: cleanUnit,
    sell_price: Math.max(0, roundMoney(sellPrice)),
    updated_at: now,
  };
  await db.put(STORES.customer_prices, rec);
  if (!cleanUnit) {
    // Eski kalit bilan bir xil bo'lsa ham boshqa unit yo'q paytda avtomatik mos keladi
  } else {
    const prod = (await db.get(STORES.products, productId)) as LocalProduct | undefined;
    const baseUnit = prod ? getProductUnit(prod.name, prod.category, prod.unit) : null;
    if (baseUnit && cleanUnit === baseUnit) {
      await db.put(STORES.customer_prices, {
        ...rec,
        key: `${customerId}__${productId}`,
      });
    }
  }
  notifyChange(STORES.customer_prices);
  return rec;
}

export async function deleteCustomerCustomPrice(
  customerId: string,
  productId: string,
  unit?: string | null
): Promise<void> {
  const db = await ensureLocalDB();
  const cleanUnit = unit?.trim() || null;
  if (cleanUnit) {
    await db.delete(STORES.customer_prices, `${customerId}__${productId}__${cleanUnit}`);
    const prod = (await db.get(STORES.products, productId)) as LocalProduct | undefined;
    const baseUnit = prod ? getProductUnit(prod.name, prod.category, prod.unit) : null;
    if (baseUnit && cleanUnit === baseUnit) {
      await db.delete(STORES.customer_prices, `${customerId}__${productId}`);
    }
  } else {
    await db.delete(STORES.customer_prices, `${customerId}__${productId}`);
  }
  notifyChange(STORES.customer_prices);
}

// ==================== CUSTOMERS ====================

export async function listLocalCustomers(): Promise<LocalCustomer[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.customers)) as LocalCustomer[];
  return all
    .filter((c) => !c.deleted_at)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return a.name.localeCompare(b.name, "uz", { numeric: true });
    });
}

export async function getLocalCustomer(id: string): Promise<LocalCustomer | null> {
  const db = await ensureLocalDB();
  const c = (await db.get(STORES.customers, id)) as LocalCustomer | undefined;
  return c && !c.deleted_at ? c : null;
}

export async function createLocalCustomer(input: {
  name: string;
  phone?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  image_url?: string | null;
  branch_id?: string | null;
  opening_balance?: number;
  credit_limit?: number;
}): Promise<LocalCustomer> {
  const db = await ensureLocalDB();
  const syncCfg = await readSyncConfigInternal(db);
  const name = input.name.trim();
  if (!name) throw new Error("Mijoz ismi kiritilmadi");
  const op = safeNumber(input.opening_balance, 0);
  const cust: LocalCustomer = {
    id: newIdempotencyKey(),
    name,
    phone: input.phone?.trim() || null,
    address: input.address?.trim() || null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    image_url: input.image_url ?? null,
    branch_id: input.branch_id ?? null,
    balance: op,
    opening_balance: op,
    credit_limit: Math.max(0, safeNumber(input.credit_limit, 0)),
    created_by: syncCfg.workerId,
    worker_name: syncCfg.workerName,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };
  await db.put(STORES.customers, cust);
  await logAudit(db, "customers", cust.id, "INSERT", null, cust as unknown as Record<string, unknown>, syncCfg.workerId, syncCfg.workerName);
  notifyChange(STORES.customers);
  return cust;
}

export async function updateLocalCustomer(
  id: string,
  patch: Partial<Omit<LocalCustomer, "id" | "created_at">>
): Promise<LocalCustomer> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.customers, id)) as LocalCustomer | undefined;
  if (!prev) throw new Error("Mijoz topilmadi");
  const next: LocalCustomer = {
    ...prev,
    ...patch,
    name: patch.name !== undefined ? patch.name.trim() : prev.name,
    updated_at: new Date().toISOString(),
  };
  await db.put(STORES.customers, next);
  await recalcCustomerBalance(id, db);
  const fresh = (await db.get(STORES.customers, id)) as LocalCustomer;
  await logAudit(db, "customers", id, "UPDATE", prev as unknown as Record<string, unknown>, fresh as unknown as Record<string, unknown>);
  notifyChange(STORES.customers);
  return fresh;
}

export async function deleteLocalCustomer(id: string): Promise<"deleted" | "archived"> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.customers, id)) as LocalCustomer | undefined;
  if (!prev) return "deleted";
  const allSales = (await db.getAll(STORES.sales)) as LocalSale[];
  const hasSales = allSales.some((s) => s.customer_id === id && !s.deleted_at);
  await db.put(STORES.customers, { ...prev, deleted_at: new Date().toISOString() });
  await logAudit(db, "customers", id, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.customers);
  return hasSales ? "archived" : "deleted";
}

export async function recalcCustomerBalance(customerId: string, existingDb?: IDBPDatabase): Promise<number> {
  const db = existingDb ?? (await ensureLocalDB());
  const cust = (await db.get(STORES.customers, customerId)) as LocalCustomer | undefined;
  if (!cust) return 0;

  const [allSales, allPayments, allReturns] = await Promise.all([
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.returns) as Promise<LocalReturn[]>,
  ]);

  const completedSales = allSales.filter((s) => s.customer_id === customerId && s.status === "completed" && !s.deleted_at);
  const debtOnlyPayments = allPayments.filter((p) => p.customer_id === customerId && !p.sale_id && !p.deleted_at);
  const debtReduceReturns = allReturns.filter(
    (r) => r.customer_id === customerId && r.refund_method === "debt_reduce" && !r.deleted_at
  );

  const localLedgerBal = computeCustomerBalance({
    opening_balance: cust.opening_balance,
    completedSales,
    debtOnlyPayments,
    debtReduceReturns,
  });
  const newBal = roundMoney(localLedgerBal + safeNumber(cust.external_balance_offset, 0));

  if (cust.balance !== newBal || (newBal <= 0 && cust.debt_promise_date)) {
    const patch: Partial<LocalCustomer> = { balance: newBal };
    if (newBal <= 0 && cust.debt_promise_date) {
      patch.debt_promise_date = null;
      patch.debt_promise_note = null;
      patch.updated_at = new Date().toISOString();
    }
    await db.put(STORES.customers, { ...cust, ...patch });
    notifyChange(STORES.customers);
  }
  return newBal;
}

export async function mergeLocalCustomers(
  sourceId: string,
  targetId: string
): Promise<{ mergedSales: number; mergedPayments: number; mergedReturns: number; targetBalance: number }> {
  if (!sourceId || !targetId || sourceId === targetId) {
    throw new Error("Birlashtirish uchun 2 ta har xil mijozni tanlang");
  }
  const db = await ensureLocalDB();
  const [source, target, allSales, allPayments, allReturns] = await Promise.all([
    db.get(STORES.customers, sourceId) as Promise<LocalCustomer | undefined>,
    db.get(STORES.customers, targetId) as Promise<LocalCustomer | undefined>,
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.returns) as Promise<LocalReturn[]>,
  ]);
  if (!source || source.deleted_at) throw new Error("Manba mijoz topilmadi");
  if (!target || target.deleted_at) throw new Error("Asosiy mijoz topilmadi");

  const now = new Date().toISOString();
  let mergedSales = 0;
  let mergedPayments = 0;
  let mergedReturns = 0;

  for (const s of allSales) {
    if (s.customer_id === sourceId && !s.deleted_at) {
      await db.put(STORES.sales, {
        ...s,
        customer_id: target.id,
        customer_name: target.name,
      });
      mergedSales += 1;
    }
  }
  for (const p of allPayments) {
    if (p.customer_id === sourceId && !p.deleted_at) {
      await db.put(STORES.payments, {
        ...p,
        customer_id: target.id,
        customer_name: target.name,
      });
      mergedPayments += 1;
    }
  }
  for (const r of allReturns) {
    if (r.customer_id === sourceId && !r.deleted_at) {
      await db.put(STORES.returns, {
        ...r,
        customer_id: target.id,
        customer_name: target.name,
      });
      mergedReturns += 1;
    }
  }

  const nextTarget: LocalCustomer = {
    ...target,
    phone: target.phone || source.phone || null,
    address: target.address || source.address || null,
    latitude: target.latitude ?? source.latitude ?? null,
    longitude: target.longitude ?? source.longitude ?? null,
    image_url: target.image_url || source.image_url || null,
    credit_limit: Math.max(safeNumber(target.credit_limit, 0), safeNumber(source.credit_limit, 0)),
    opening_balance: roundMoney(safeNumber(target.opening_balance, 0) + safeNumber(source.opening_balance, 0)),
    external_balance_offset: roundMoney(
      safeNumber(target.external_balance_offset, 0) + safeNumber(source.external_balance_offset, 0)
    ),
    debt_promise_date: target.debt_promise_date || source.debt_promise_date || null,
    debt_promise_note: target.debt_promise_note || source.debt_promise_note || null,
    updated_at: now,
  };
  await db.put(STORES.customers, nextTarget);
  await db.put(STORES.customers, {
    ...source,
    deleted_at: now,
    updated_at: now,
  });

  const targetBalance = await recalcCustomerBalance(target.id, db);
  await logAudit(
    db,
    "customers",
    target.id,
    "UPDATE",
    target as unknown as Record<string, unknown>,
    { merged_from: source.id, merged_from_name: source.name, mergedSales, mergedPayments, mergedReturns, targetBalance }
  );

  notifyChange(STORES.customers);
  notifyChange(STORES.sales);
  notifyChange(STORES.payments);
  notifyChange(STORES.returns);
  return { mergedSales, mergedPayments, mergedReturns, targetBalance };
}

// ==================== SHIFTS (SMENA) ====================

export async function listLocalShifts(): Promise<LocalShift[]> {
  const db = await ensureLocalDB();
  const [shifts, whs, brs] = await Promise.all([
    db.getAll(STORES.shifts) as Promise<LocalShift[]>,
    listLocalWarehouses(),
    listLocalBranches(),
  ]);
  const wMap = new Map(whs.map((w) => [w.id, w.name]));
  const bMap = new Map(brs.map((b) => [b.id, b.name]));
  return shifts
    .map((s) => ({
      ...s,
      warehouses: s.warehouse_id ? { name: wMap.get(s.warehouse_id) ?? s.warehouse_name ?? "—" } : null,
      branches: s.branch_id ? { name: bMap.get(s.branch_id) ?? s.branch_name ?? "—" } : null,
    }))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
}

export async function getLocalOpenShifts(): Promise<LocalShift[]> {
  const all = await listLocalShifts();
  return all.filter((s) => s.status === "open");
}

export async function getLocalActiveShift(warehouseId?: string): Promise<LocalShift | null> {
  const open = await getLocalOpenShifts();
  if (warehouseId) return open.find((s) => s.warehouse_id === warehouseId) ?? open[0] ?? null;
  return open[0] ?? null;
}

export async function computeShiftLiveStats(shiftId: string, existingDb?: IDBPDatabase) {
  const db = existingDb ?? (await ensureLocalDB());
  const [allSales, allPayments, allExpenses, allReturns] = await Promise.all([
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.expenses) as Promise<LocalExpense[]>,
    db.getAll(STORES.returns) as Promise<LocalReturn[]>,
  ]);
  const sales = allSales.filter((s) => s.shift_id === shiftId && s.status === "completed" && !s.deleted_at);
  const debtPays = allPayments.filter((p) => p.shift_id === shiftId && !p.sale_id && !p.deleted_at);
  const shiftExpenses = allExpenses.filter((e) => e.shift_id === shiftId && !e.deleted_at);
  const shiftCashRefunds = allReturns.filter(
    (r) => r.shift_id === shiftId && r.refund_method === "cash_refund" && !r.deleted_at
  );

  const cashFromSales = sales.reduce(
    (acc, s) =>
      acc +
      (safeNumber(s.cash_paid, 0) > 0
        ? safeNumber(s.cash_paid, 0)
        : s.payment_method === "cash"
          ? safeNumber(s.amount_paid, 0)
          : 0),
    0
  );
  const clickFromSales = sales.reduce(
    (acc, s) =>
      acc +
      (safeNumber(s.click_paid, 0) > 0
        ? safeNumber(s.click_paid, 0)
        : s.payment_method === "click"
          ? safeNumber(s.amount_paid, 0)
          : 0),
    0
  );
  const cashFromDebt = debtPays.filter((p) => p.method === "cash").reduce((acc, p) => acc + safeNumber(p.amount, 0), 0);
  const clickFromDebt = debtPays.filter((p) => p.method === "click").reduce((acc, p) => acc + safeNumber(p.amount, 0), 0);
  const expensesTotal = shiftExpenses.reduce((acc, e) => acc + safeNumber(e.amount, 0), 0);
  const cashRefundsTotal = shiftCashRefunds.reduce((acc, r) => acc + safeNumber(r.total_return, 0), 0);

  return {
    count: sales.length,
    sales: sales.reduce((acc, s) => acc + safeNumber(s.total_sale, 0), 0),
    cash: roundMoney(cashFromSales + cashFromDebt - expensesTotal - cashRefundsTotal),
    grossCash: roundMoney(cashFromSales + cashFromDebt),
    expenses: roundMoney(expensesTotal),
    cashRefunds: roundMoney(cashRefundsTotal),
    click: clickFromSales + clickFromDebt,
    debt: sales.reduce((acc, s) => acc + safeNumber(s.remaining_debt, 0), 0),
  };
}

export async function recalcShiftStats(shiftId: string | null, existingDb?: IDBPDatabase): Promise<void> {
  if (!shiftId) return;
  const db = existingDb ?? (await ensureLocalDB());
  const sh = (await db.get(STORES.shifts, shiftId)) as LocalShift | undefined;
  if (!sh) return;
  const stats = await computeShiftLiveStats(shiftId, db);
  const expected = safeNumber(sh.opening_cash, 0) + stats.cash;
  const updated: LocalShift = {
    ...sh,
    sales_count: stats.count,
    total_sales: stats.sales,
    total_cash: stats.cash,
    total_click: stats.click,
    total_debt: stats.debt,
    expected_cash: expected,
    difference: sh.closing_cash !== null ? sh.closing_cash - expected : sh.difference,
  };
  await db.put(STORES.shifts, updated);
  notifyChange(STORES.shifts);
}

export async function openLocalShift(input: {
  warehouse_id: string;
  branch_id?: string | null;
  opening_cash?: number;
  cashier_name?: string;
  user_id?: string;
}): Promise<LocalShift> {
  const db = await ensureLocalDB();
  const whs = await listLocalWarehouses();
  const wh = whs.find((w) => w.id === input.warehouse_id) ?? whs[0];
  const brs = await listLocalBranches();
  const br = brs.find((b) => b.id === (input.branch_id ?? wh?.branch_id)) ?? brs[0];
  const sh: LocalShift = {
    id: newIdempotencyKey(),
    branch_id: br?.id ?? null,
    warehouse_id: wh?.id ?? input.warehouse_id,
    warehouse_name: wh?.name ?? "Asosiy ombor",
    branch_name: br?.name ?? "Asosiy do'kon",
    user_id: input.user_id ?? "local-owner",
    cashier_name: input.cashier_name ?? "Muzaffar",
    opening_cash: Math.max(0, roundMoney(input.opening_cash ?? 0)),
    expected_cash: Math.max(0, roundMoney(input.opening_cash ?? 0)),
    closing_cash: null,
    difference: null,
    total_sales: 0,
    total_cash: 0,
    total_click: 0,
    total_debt: 0,
    sales_count: 0,
    note: null,
    status: "open",
    opened_at: new Date().toISOString(),
    closed_at: null,
  };
  await db.put(STORES.shifts, sh);
  notifyChange(STORES.shifts);
  return sh;
}

export async function closeLocalShift(shiftId: string, closingCash: number, note?: string | null): Promise<LocalShift> {
  const db = await ensureLocalDB();
  const sh = (await db.get(STORES.shifts, shiftId)) as LocalShift | undefined;
  if (!sh) throw new Error("Smena topilmadi");
  const stats = await computeShiftLiveStats(shiftId, db);
  const expected = safeNumber(sh.opening_cash, 0) + stats.cash;
  const closed: LocalShift = {
    ...sh,
    status: "closed",
    closed_at: new Date().toISOString(),
    closing_cash: roundMoney(closingCash),
    expected_cash: expected,
    difference: roundMoney(closingCash) - expected,
    total_sales: stats.sales,
    total_cash: stats.cash,
    total_click: stats.click,
    total_debt: stats.debt,
    sales_count: stats.count,
    note: note?.trim() || null,
  };
  await db.put(STORES.shifts, closed);
  notifyChange(STORES.shifts);
  return closed;
}

export async function deleteLocalShift(shiftId: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.shifts, shiftId)) as LocalShift | undefined;
  await db.delete(STORES.shifts, shiftId);
  await logAudit(db, "shifts", shiftId, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.shifts);
}

// ==================== SALES (CHEKSLIZ ERKIN SAVDO) ====================

export interface ProcessLocalSaleInput {
  branch_id?: string | null;
  warehouse_id: string;
  customer_id: string | null; // null means walk-in customer (allowed freely!)
  items: Array<{
    product_id: string;
    quantity: number;
    sell_price: number;
    total_price: number;
    unit?: string | null;
  }>;
  subtotal: number;
  discount_amount: number;
  total_sale: number;
  amount_paid: number;
  payment_method: "cash" | "click" | "split";
  cash_paid: number;
  click_paid: number;
  remaining_debt: number;
  user_id?: string;
  cashier_name?: string;
  note?: string | null;
  idempotency_key: string;
}

async function consumeFifoOrFallback(
  db: IDBPDatabase,
  productId: string,
  warehouseId: string,
  quantity: number,
  preloadedBatches?: LocalBatch[]
): Promise<{ costPricePerUnit: number; totalCost: number }> {
  const prod = (await db.get(STORES.products, productId)) as LocalProduct | undefined;
  const fallbackCost = safeNumber(prod?.cost_price, 0);
  const allBatches = preloadedBatches ?? ((await db.getAll(STORES.batches)) as LocalBatch[]);
  const matching = allBatches
    .filter((b) => b.product_id === productId && b.warehouse_id === warehouseId && b.remaining > 0)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  let remainingNeeded = quantity;
  let totalCost = 0;

  for (const b of matching) {
    if (remainingNeeded <= 0) break;
    const used = Math.min(b.remaining, remainingNeeded);
    b.remaining = roundQty(b.remaining - used);
    await db.put(STORES.batches, b);
    totalCost += used * b.cost_price;
    remainingNeeded = roundQty(remainingNeeded - used);
  }

  // Unlimited freedom: any quantity beyond available batches uses fallback cost cleanly without error!
  if (remainingNeeded > 0) {
    totalCost += remainingNeeded * fallbackCost;
  }

  totalCost = Math.round(totalCost);
  const costPricePerUnit = quantity > 0 ? roundMoney(totalCost / quantity) : fallbackCost;

  if (prod) {
    await db.put(STORES.products, {
      ...prod,
      stock_qty: roundQty(prod.stock_qty - quantity), // Allows negative cleanly!
      sold_qty: roundQty((prod.sold_qty ?? 0) + quantity),
    });
  }

  return { costPricePerUnit, totalCost };
}

export async function processLocalSale(input: ProcessLocalSaleInput): Promise<LocalSale> {
  const db = await ensureLocalDB();

  // Idempotency protection — O(1) indexed lookup first, never double charge!
  let dup: LocalSale | undefined;
  try {
    dup = (await db.getFromIndex(STORES.sales, "idempotency_key", input.idempotency_key)) as LocalSale | undefined;
  } catch {
    const existingSales = (await db.getAll(STORES.sales)) as LocalSale[];
    dup = existingSales.find((s) => s.idempotency_key === input.idempotency_key);
  }
  if (dup) return dup;

  if (!input.items.length) throw new Error("Savat bo'sh");
  if (!input.customer_id || input.customer_id === "walkin") {
    throw new Error("Mijoz tanlanishi shart! Mijozsiz sotuv mumkin emas.");
  }

  const [whs, brs, cust, activeShift, syncCfg, cachedBatches] = await Promise.all([
    listLocalWarehouses(),
    listLocalBranches(),
    getLocalCustomer(input.customer_id),
    getLocalActiveShift(input.warehouse_id),
    readSyncConfigInternal(db),
    db.getAll(STORES.batches) as Promise<LocalBatch[]>,
  ]);
  if (!cust) {
    throw new Error("Tanlangan mijoz topilmadi");
  }

  const wh = whs.find((w) => w.id === input.warehouse_id) ?? whs[0];
  const br = brs.find((b) => b.id === (input.branch_id ?? wh?.branch_id)) ?? brs[0];
  const now = new Date().toISOString();
  const saleId = newIdempotencyKey();

  const saleItems: LocalSaleItem[] = [];
  let totalCost = 0;

  for (const item of input.items) {
    const qty = roundQty(item.quantity);
    if (qty <= 0) continue;
    const prod = (await db.get(STORES.products, item.product_id)) as LocalProduct | undefined;
    const baseUnit = getProductUnit(prod?.name, prod?.category, prod?.unit);
    const itemUnit = item.unit?.trim() || baseUnit;
    const stockDeductQty =
      itemUnit === "kg" && baseUnit !== "kg" && Number(prod?.kg_factor) > 0
        ? roundQty(qty / Number(prod!.kg_factor))
        : qty;
    const fifo = await consumeFifoOrFallback(db, item.product_id, wh?.id ?? input.warehouse_id, stockDeductQty, cachedBatches);
    totalCost += fifo.totalCost;

    saleItems.push({
      id: newIdempotencyKey(),
      product_id: item.product_id,
      product_name: prod?.name ?? "Mahsulot",
      category: prod?.category ?? null,
      unit: itemUnit,
      quantity: qty,
      sell_price: roundMoney(item.sell_price),
      cost_price: fifo.costPricePerUnit,
      total_price: roundMoney(item.total_price),
      total_cost: fifo.totalCost,
    });

    // Save last custom price per customer + unit (helpful recall for dona/pachka AND kg!)
    if (cust) {
      await db.put(STORES.customer_prices, {
        key: `${cust.id}__${item.product_id}__${itemUnit}`,
        customer_id: cust.id,
        product_id: item.product_id,
        unit: itemUnit,
        sell_price: roundMoney(item.sell_price),
        updated_at: now,
      } satisfies LocalCustomerProductPrice);
      if (itemUnit === baseUnit) {
        await db.put(STORES.customer_prices, {
          key: `${cust.id}__${item.product_id}`,
          customer_id: cust.id,
          product_id: item.product_id,
          unit: itemUnit,
          sell_price: roundMoney(item.sell_price),
          updated_at: now,
        } satisfies LocalCustomerProductPrice);
      }
    }
  }

  const totalSale = roundMoney(input.total_sale);
  const amountPaid = roundMoney(input.amount_paid);
  const remainingDebt = Math.max(0, roundMoney(totalSale - amountPaid));

  const sale: LocalSale = {
    id: saleId,
    branch_id: br?.id ?? null,
    warehouse_id: wh?.id ?? input.warehouse_id,
    customer_id: cust?.id ?? null,
    customer_name: cust?.name ?? null,
    branch_name: br?.name ?? null,
    warehouse_name: wh?.name ?? null,
    subtotal: roundMoney(input.subtotal),
    discount_amount: roundMoney(input.discount_amount),
    total_sale: totalSale,
    total_cost: totalCost,
    profit: roundMoney(totalSale - totalCost),
    amount_paid: amountPaid,
    remaining_debt: remainingDebt,
    payment_method: input.payment_method,
    cash_paid: roundMoney(input.cash_paid),
    click_paid: roundMoney(input.click_paid),
    status: "completed",
    created_by: syncCfg.workerId || input.user_id || "local-owner",
    cashier_name: syncCfg.workerName || input.cashier_name || "Muzaffar",
    worker_id: syncCfg.workerId,
    device_id: syncCfg.deviceId,
    shift_id: activeShift?.id ?? null,
    note: input.note?.trim() || null,
    items: saleItems,
    created_at: now,
    idempotency_key: input.idempotency_key,
  };

  await db.put(STORES.sales, sale);

  // Record accurate payment rows (handles split cash + click cleanly!)
  if (sale.cash_paid > 0) {
    await db.put(STORES.payments, {
      id: newIdempotencyKey(),
      sale_id: sale.id,
      customer_id: sale.customer_id,
      customer_name: sale.customer_name,
      branch_id: sale.branch_id,
      shift_id: sale.shift_id,
      amount: sale.cash_paid,
      method: "cash",
      note: null,
      created_by: sale.created_by,
      worker_id: syncCfg.workerId,
      worker_name: syncCfg.workerName,
      device_id: syncCfg.deviceId,
      created_at: now,
      idempotency_key: `${input.idempotency_key}-cash`,
    } satisfies LocalPayment);
  }
  if (sale.click_paid > 0) {
    await db.put(STORES.payments, {
      id: newIdempotencyKey(),
      sale_id: sale.id,
      customer_id: sale.customer_id,
      customer_name: sale.customer_name,
      branch_id: sale.branch_id,
      shift_id: sale.shift_id,
      amount: sale.click_paid,
      method: "click",
      note: null,
      created_by: sale.created_by,
      worker_id: syncCfg.workerId,
      worker_name: syncCfg.workerName,
      device_id: syncCfg.deviceId,
      created_at: now,
      idempotency_key: `${input.idempotency_key}-click`,
    } satisfies LocalPayment);
  }

  if (sale.customer_id) {
    await recalcCustomerBalance(sale.customer_id, db);
  }
  if (sale.shift_id) {
    await recalcShiftStats(sale.shift_id, db);
  }

  await logAudit(db, "sales", sale.id, "INSERT", null, sale as unknown as Record<string, unknown>, syncCfg.workerId, syncCfg.workerName);
  notifyChange(STORES.sales);
  notifyChange(STORES.payments);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
  return sale;
}

export async function listLocalSales(opts?: {
  fromTs?: number;
  toTs?: number;
  branchId?: string;
  customerId?: string;
  shiftId?: string;
  workerId?: string;
  includeRolledBack?: boolean;
}) {
  const db = await ensureLocalDB();
  const [sales, customers, branches] = await Promise.all([
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
    db.getAll(STORES.branches) as Promise<LocalBranch[]>,
  ]);
  const cMap = new Map(customers.map((c) => [c.id, c]));
  const bMap = new Map(branches.map((b) => [b.id, b]));

  return sales
    .filter((s) => {
      if (s.deleted_at) return false;
      if (!opts?.includeRolledBack && s.status === "rolled_back") return false;
      const ms = new Date(s.created_at).getTime();
      if (opts?.fromTs !== undefined && ms < opts.fromTs) return false;
      if (opts?.toTs !== undefined && ms > opts.toTs) return false;
      if (opts?.branchId && opts.branchId !== "all" && s.branch_id !== opts.branchId) return false;
      if (opts?.customerId && s.customer_id !== opts.customerId) return false;
      if (opts?.shiftId && s.shift_id !== opts.shiftId) return false;
      if (opts?.workerId && opts.workerId !== "all") {
        const sid = s.worker_id || s.created_by;
        if (sid !== opts.workerId) return false;
      }
      return true;
    })
    .map((s) => {
      const c = s.customer_id ? cMap.get(s.customer_id) : undefined;
      const b = s.branch_id ? bMap.get(s.branch_id) : undefined;
      return {
        ...s,
        customers: c ? { id: c.id, name: c.name, phone: c.phone, balance: c.balance } : s.customer_name ? { id: s.customer_id ?? "", name: s.customer_name, phone: null, balance: 0 } : null,
        branches: b ? { name: b.name } : s.branch_name ? { name: s.branch_name } : null,
        sale_items: s.items.map((it) => ({
          ...it,
          products: { name: it.product_name, category: it.category },
        })),
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getLocalSale(id: string) {
  const db = await ensureLocalDB();
  const sale = (await db.get(STORES.sales, id)) as LocalSale | undefined;
  if (!sale) return null;
  const [cust, wh, br] = await Promise.all([
    sale.customer_id ? getLocalCustomer(sale.customer_id) : Promise.resolve(null),
    sale.warehouse_id ? (db.get(STORES.warehouses, sale.warehouse_id) as Promise<LocalWarehouse | undefined>) : Promise.resolve(undefined),
    sale.branch_id ? (db.get(STORES.branches, sale.branch_id) as Promise<LocalBranch | undefined>) : Promise.resolve(undefined),
  ]);
  return {
    ...sale,
    customers: cust ? { name: cust.name, phone: cust.phone } : sale.customer_name ? { name: sale.customer_name, phone: null } : null,
    warehouses: wh ? { name: wh.name } : sale.warehouse_name ? { name: sale.warehouse_name } : null,
    branches: br ? { name: br.name } : sale.branch_name ? { name: sale.branch_name } : null,
  };
}

export async function updateLocalSalePayment(
  saleId: string,
  amountPaid: number,
  paymentMethod: "cash" | "click",
  customerId: string | null
): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.sales, saleId)) as LocalSale | undefined;
  if (!prev) throw new Error("Sotuv topilmadi");

  const oldCustomerId = prev.customer_id;
  const cust = customerId ? await getLocalCustomer(customerId) : null;
  const paid = Math.max(0, roundMoney(amountPaid));
  const rem = Math.max(0, roundMoney(prev.total_sale - paid));

  const next: LocalSale = {
    ...prev,
    amount_paid: paid,
    payment_method: paymentMethod,
    cash_paid: paymentMethod === "cash" ? paid : 0,
    click_paid: paymentMethod === "click" ? paid : 0,
    remaining_debt: rem,
    customer_id: cust?.id ?? null,
    customer_name: cust?.name ?? null,
  };
  await db.put(STORES.sales, next);

  // Soft-delete replaced sale-linked payment rows so sync propagates removals cleanly
  const now = new Date().toISOString();
  const allPays = (await db.getAll(STORES.payments)) as LocalPayment[];
  for (const p of allPays) {
    if (p.sale_id === saleId && !p.deleted_at) {
      await db.put(STORES.payments, { ...p, deleted_at: now });
    }
  }
  if (paid > 0) {
    await db.put(STORES.payments, {
      id: newIdempotencyKey(),
      sale_id: saleId,
      customer_id: next.customer_id,
      customer_name: next.customer_name,
      branch_id: next.branch_id,
      shift_id: next.shift_id,
      amount: paid,
      method: paymentMethod,
      note: null,
      created_by: next.created_by,
      worker_id: next.worker_id ?? null,
      worker_name: next.cashier_name ?? null,
      device_id: next.device_id ?? null,
      created_at: next.created_at,
      idempotency_key: `upd-${saleId}-${Date.now()}`,
      deleted_at: null,
    } satisfies LocalPayment);
  }

  if (oldCustomerId) await recalcCustomerBalance(oldCustomerId, db);
  if (next.customer_id && next.customer_id !== oldCustomerId) await recalcCustomerBalance(next.customer_id, db);
  if (next.shift_id) await recalcShiftStats(next.shift_id, db);

  await logAudit(db, "sales", saleId, "UPDATE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.sales);
  notifyChange(STORES.payments);
}

/**
 * Mijoz biriktirilmagan eski sotuvlarni vaqt bo'yicha tartibda olish.
 * Har bir sotuv alohida qator sifatida qaytariladi (birlashib ketmaydi).
 */
export async function listUnassignedLocalSales(): Promise<LocalSale[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.sales)) as LocalSale[];
  return all
    .filter((s) => s.status !== "rolled_back" && !s.customer_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * Mavjud sotuvga mijoz biriktirish (to'lov summalari va bo'lib to'lashlarni buzmasdan!).
 * Eski "Mijozsiz" sotuvlarni ajratish va har bir mijozga bog'lash uchun ishlatiladi.
 */
export async function assignLocalSaleCustomer(saleId: string, customerId: string): Promise<LocalSale> {
  if (!customerId || customerId === "walkin") {
    throw new Error("Haqiqiy mijozni tanlang");
  }
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.sales, saleId)) as LocalSale | undefined;
  if (!prev) throw new Error("Sotuv topilmadi");
  if (prev.status === "rolled_back") throw new Error("Bekor qilingan sotuvni tahrirlab bo'lmaydi");

  const cust = await getLocalCustomer(customerId);
  if (!cust) throw new Error("Mijoz topilmadi");

  const oldCustomerId = prev.customer_id;
  const next: LocalSale = {
    ...prev,
    customer_id: cust.id,
    customer_name: cust.name,
  };
  await db.put(STORES.sales, next);

  const payments = (await db.getAll(STORES.payments)) as LocalPayment[];
  for (const p of payments) {
    if (p.sale_id === saleId) {
      await db.put(STORES.payments, {
        ...p,
        customer_id: cust.id,
        customer_name: cust.name,
      });
    }
  }

  const now = new Date().toISOString();
  for (const it of next.items ?? []) {
    if (it.sell_price > 0) {
      await db.put(STORES.customer_prices, {
        key: `${cust.id}__${it.product_id}`,
        customer_id: cust.id,
        product_id: it.product_id,
        sell_price: it.sell_price,
        updated_at: now,
      } satisfies LocalCustomerProductPrice);
    }
  }

  if (oldCustomerId && oldCustomerId !== cust.id) {
    await recalcCustomerBalance(oldCustomerId, db);
  }
  await recalcCustomerBalance(cust.id, db);

  await logAudit(
    db,
    "sales",
    saleId,
    "UPDATE",
    prev as unknown as Record<string, unknown>,
    next as unknown as Record<string, unknown>
  );
  notifyChange(STORES.sales);
  notifyChange(STORES.payments);
  notifyChange(STORES.customers);
  notifyChange(STORES.customer_prices);
  return next;
}

export async function updateLocalSaleItems(
  saleId: string,
  items: Array<{ product_id: string; quantity: number; sell_price: number }>
): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.sales, saleId)) as LocalSale | undefined;
  if (!prev) throw new Error("Sotuv topilmadi");

  // Restore previous product stock/sold stats & warehouse batch
  const toBaseQty = (prod: LocalProduct | undefined, qty: number, unit?: string | null) => {
    const baseUnit = prod ? getProductUnit(prod.name, prod.category, prod.unit) : "dona";
    if (unit === "kg" && baseUnit !== "kg" && safeNumber(prod?.kg_factor, 0) > 0) {
      return roundQty(qty / safeNumber(prod?.kg_factor, 1));
    }
    return roundQty(qty);
  };

  for (const oldItem of prev.items) {
    const prod = (await db.get(STORES.products, oldItem.product_id)) as LocalProduct | undefined;
    const baseQty = toBaseQty(prod, oldItem.quantity, oldItem.unit);
    if (prod) {
      await db.put(STORES.products, {
        ...prod,
        stock_qty: roundQty(prod.stock_qty + baseQty),
        sold_qty: Math.max(0, roundQty((prod.sold_qty ?? 0) - baseQty)),
      });
    }
    if (prev.warehouse_id && baseQty > 0) {
      await db.put(STORES.batches, {
        id: newIdempotencyKey(),
        product_id: oldItem.product_id,
        warehouse_id: prev.warehouse_id,
        quantity: baseQty,
        remaining: baseQty,
        cost_price: safeNumber(prod?.cost_price, 0),
        created_at: new Date().toISOString(),
      } satisfies LocalBatch);
    }
  }

  const nextItems: LocalSaleItem[] = [];
  let totalSale = 0;
  let totalCost = 0;

  for (const it of items) {
    const qty = roundQty(it.quantity);
    if (qty <= 0) continue;
    const prod = (await db.get(STORES.products, it.product_id)) as LocalProduct | undefined;
    const sellPrice = Math.max(0, roundMoney(it.sell_price));
    const costPrice = safeNumber(prod?.cost_price, 0);
    const linePrice = Math.round(qty * sellPrice);
    const lineCost = Math.round(qty * costPrice);
    totalSale += linePrice;
    totalCost += lineCost;

    nextItems.push({
      id: newIdempotencyKey(),
      product_id: it.product_id,
      product_name: prod?.name ?? "Mahsulot",
      category: prod?.category ?? null,
      unit: prod?.unit || getProductUnit(prod?.name, prod?.category),
      quantity: qty,
      sell_price: sellPrice,
      cost_price: costPrice,
      total_price: linePrice,
      total_cost: lineCost,
    });

    if (prod) {
      await db.put(STORES.products, {
        ...prod,
        stock_qty: roundQty(prod.stock_qty - qty),
        sold_qty: roundQty((prod.sold_qty ?? 0) + qty),
      });
    }
  }

  const discount = Math.max(0, safeNumber(prev.discount_amount, 0));
  const finalSale = Math.max(0, roundMoney(totalSale - discount));

  const next: LocalSale = {
    ...prev,
    items: nextItems,
    subtotal: totalSale,
    discount_amount: discount,
    total_sale: finalSale,
    total_cost: totalCost,
    profit: finalSale - totalCost,
    remaining_debt: Math.max(0, roundMoney(finalSale - prev.amount_paid)),
  };

  await db.put(STORES.sales, next);
  if (next.customer_id) await recalcCustomerBalance(next.customer_id, db);
  if (next.shift_id) await recalcShiftStats(next.shift_id, db);
  await logAudit(db, "sales", saleId, "UPDATE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.sales);
  notifyChange(STORES.products);
}

export async function rollbackOrDeleteLocalSale(saleId: string, hardDelete = false): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.sales, saleId)) as LocalSale | undefined;
  if (!prev) return;

  if (prev.status === "completed") {
    for (const item of prev.items) {
      const prod = (await db.get(STORES.products, item.product_id)) as LocalProduct | undefined;
      const baseUnit = prod ? getProductUnit(prod.name, prod.category, prod.unit) : "dona";
      const baseQty =
        item.unit === "kg" && baseUnit !== "kg" && safeNumber(prod?.kg_factor, 0) > 0
          ? roundQty(item.quantity / safeNumber(prod?.kg_factor, 1))
          : roundQty(item.quantity);
      if (prod) {
        await db.put(STORES.products, {
          ...prod,
          stock_qty: roundQty(prod.stock_qty + baseQty),
          sold_qty: Math.max(0, roundQty((prod.sold_qty ?? 0) - baseQty)),
        });
      }
      if (prev.warehouse_id && baseQty > 0) {
        await db.put(STORES.batches, {
          id: newIdempotencyKey(),
          product_id: item.product_id,
          warehouse_id: prev.warehouse_id,
          quantity: baseQty,
          remaining: baseQty,
          cost_price: safeNumber(prod?.cost_price, 0),
          created_at: new Date().toISOString(),
        } satisfies LocalBatch);
      }
    }
  }

  const now = new Date().toISOString();
  const allPays = (await db.getAll(STORES.payments)) as LocalPayment[];
  for (const p of allPays) {
    if (p.sale_id === saleId && !p.deleted_at) {
      await db.put(STORES.payments, { ...p, deleted_at: now });
    }
  }

  if (hardDelete) {
    await db.put(STORES.sales, { ...prev, status: "rolled_back", deleted_at: now } satisfies LocalSale);
  } else {
    await db.put(STORES.sales, { ...prev, status: "rolled_back" } satisfies LocalSale);
  }

  if (prev.customer_id) await recalcCustomerBalance(prev.customer_id, db);
  if (prev.shift_id) await recalcShiftStats(prev.shift_id, db);
  await logAudit(db, "sales", saleId, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.sales);
  notifyChange(STORES.payments);
  notifyChange(STORES.products);
}

// ==================== DEBT PAYMENTS ====================

export async function processLocalDebtPayment(input: {
  customer_id: string;
  amount: number;
  method: "cash" | "click";
  note?: string | null;
  user_id?: string;
  warehouse_id?: string | null;
  idempotency_key: string;
}): Promise<LocalPayment> {
  const db = await ensureLocalDB();
  const [allPays, syncCfg] = await Promise.all([
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    readSyncConfigInternal(db),
  ]);
  const dup = allPays.find((p) => p.idempotency_key === input.idempotency_key);
  if (dup) return dup;

  const cust = await getLocalCustomer(input.customer_id);
  const activeShift = await getLocalActiveShift(input.warehouse_id ?? undefined);

  const payment: LocalPayment = {
    id: newIdempotencyKey(),
    sale_id: null,
    customer_id: input.customer_id,
    customer_name: cust?.name ?? null,
    branch_id: cust?.branch_id ?? activeShift?.branch_id ?? null,
    shift_id: activeShift?.id ?? null,
    amount: Math.max(0, roundMoney(input.amount)),
    method: input.method,
    note: input.note?.trim() || null,
    created_by: syncCfg.workerId || input.user_id || "local-owner",
    worker_id: syncCfg.workerId,
    worker_name: syncCfg.workerName,
    device_id: syncCfg.deviceId,
    created_at: new Date().toISOString(),
    idempotency_key: input.idempotency_key,
  };

  await db.put(STORES.payments, payment);
  await recalcCustomerBalance(input.customer_id, db);
  if (payment.shift_id) await recalcShiftStats(payment.shift_id, db);
  await logAudit(db, "payments", payment.id, "INSERT", null, payment as unknown as Record<string, unknown>, syncCfg.workerId, syncCfg.workerName);
  notifyChange(STORES.payments);
  return payment;
}

export async function listLocalPayments(opts?: { customerId?: string; fromTs?: number; toTs?: number }) {
  const db = await ensureLocalDB();
  const [payments, customers, sales] = await Promise.all([
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
  ]);
  const cMap = new Map(customers.map((c) => [c.id, c]));
  const sMap = new Map(sales.map((s) => [s.id, s]));

  return payments
    .filter((p) => {
      if (p.deleted_at) return false;
      if (opts?.customerId && p.customer_id !== opts.customerId) return false;
      const ms = new Date(p.created_at).getTime();
      if (opts?.fromTs !== undefined && ms < opts.fromTs) return false;
      if (opts?.toTs !== undefined && ms > opts.toTs) return false;
      return true;
    })
    .map((p) => {
      const c = p.customer_id ? cMap.get(p.customer_id) : undefined;
      const s = p.sale_id ? sMap.get(p.sale_id) : undefined;
      return {
        ...p,
        customers: c ? { id: c.id, name: c.name, balance: c.balance, branch_id: c.branch_id } : p.customer_name ? { id: p.customer_id ?? "", name: p.customer_name, balance: 0, branch_id: p.branch_id } : null,
        sales: s ? { customer_id: s.customer_id, branch_id: s.branch_id } : null,
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function updateLocalDebtPayment(paymentId: string, amount: number, method: "cash" | "click", note?: string | null): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.payments, paymentId)) as LocalPayment | undefined;
  if (!prev) throw new Error("To'lov topilmadi");
  const next: LocalPayment = {
    ...prev,
    amount: Math.max(0, roundMoney(amount)),
    method,
    note: note?.trim() || null,
  };
  await db.put(STORES.payments, next);
  if (prev.customer_id) await recalcCustomerBalance(prev.customer_id, db);
  if (prev.shift_id) await recalcShiftStats(prev.shift_id, db);
  await logAudit(db, "payments", paymentId, "UPDATE", prev as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.payments);
}

export async function deleteLocalDebtPayment(paymentId: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.payments, paymentId)) as LocalPayment | undefined;
  if (!prev) return;
  await db.put(STORES.payments, { ...prev, deleted_at: new Date().toISOString() });
  if (prev.customer_id) await recalcCustomerBalance(prev.customer_id, db);
  if (prev.shift_id) await recalcShiftStats(prev.shift_id, db);
  await logAudit(db, "payments", paymentId, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.payments);
}

// ==================== PURCHASES, TRANSFERS, DAMAGES, AUDIT ====================

export async function listLocalPurchases() {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.purchases)) as LocalPurchase[];
  return all
    .map((p) => ({
      ...p,
      products: { name: p.product_name, category: p.product_category ?? null },
      warehouses: { name: p.warehouse_name },
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function processLocalPurchase(input: {
  product_id: string;
  warehouse_id: string;
  quantity: number;
  cost_price: number;
  note?: string | null;
  user_id?: string;
}): Promise<LocalPurchase> {
  const db = await ensureLocalDB();
  const prod = (await db.get(STORES.products, input.product_id)) as LocalProduct | undefined;
  const wh = (await db.get(STORES.warehouses, input.warehouse_id)) as LocalWarehouse | undefined;
  const qty = roundQty(input.quantity);
  const cost = Math.max(0, roundMoney(input.cost_price));
  if (qty <= 0) throw new Error("Miqdor 0 dan katta bo'lishi kerak");

  const now = new Date().toISOString();
  const batchId = newIdempotencyKey();
  await db.put(STORES.batches, {
    id: batchId,
    product_id: input.product_id,
    warehouse_id: input.warehouse_id,
    quantity: qty,
    remaining: qty,
    cost_price: cost,
    created_at: now,
  } satisfies LocalBatch);

  if (prod) {
    await db.put(STORES.products, {
      ...prod,
      cost_price: cost,
      stock_qty: roundQty(prod.stock_qty + qty),
    });
  }

  const pur: LocalPurchase = {
    id: newIdempotencyKey(),
    product_id: input.product_id,
    product_name: prod?.name ?? "—",
    product_category: prod?.category ?? null,
    warehouse_id: input.warehouse_id,
    warehouse_name: wh?.name ?? "—",
    batch_id: batchId,
    quantity: qty,
    cost_price: cost,
    total_cost: Math.round(qty * cost),
    note: input.note?.trim() || null,
    created_by: input.user_id ?? "local-owner",
    created_at: now,
  };
  await db.put(STORES.purchases, pur);
  notifyChange(STORES.purchases);
  notifyChange(STORES.batches);
  notifyChange(STORES.products);
  return pur;
}

export async function updateLocalPurchase(id: string, quantity: number, costPrice: number, note?: string | null): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.purchases, id)) as LocalPurchase | undefined;
  if (!prev) throw new Error("Xarid topilmadi");
  const qty = roundQty(quantity);
  const cost = Math.max(0, roundMoney(costPrice));
  const diff = roundQty(qty - prev.quantity);

  const batch = (await db.get(STORES.batches, prev.batch_id)) as LocalBatch | undefined;
  if (batch) {
    await db.put(STORES.batches, {
      ...batch,
      quantity: qty,
      remaining: Math.max(0, roundQty(batch.remaining + diff)),
      cost_price: cost,
    });
  }
  const prod = (await db.get(STORES.products, prev.product_id)) as LocalProduct | undefined;
  if (prod) {
    await db.put(STORES.products, {
      ...prod,
      cost_price: cost,
      stock_qty: roundQty(prod.stock_qty + diff),
    });
  }
  await db.put(STORES.purchases, {
    ...prev,
    quantity: qty,
    cost_price: cost,
    total_cost: Math.round(qty * cost),
    note: note?.trim() || null,
  } satisfies LocalPurchase);
  notifyChange(STORES.purchases);
  notifyChange(STORES.batches);
  notifyChange(STORES.products);
}

export async function deleteLocalPurchase(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.purchases, id)) as LocalPurchase | undefined;
  if (!prev) return;
  await db.delete(STORES.batches, prev.batch_id);
  const prod = (await db.get(STORES.products, prev.product_id)) as LocalProduct | undefined;
  if (prod) {
    await db.put(STORES.products, {
      ...prod,
      stock_qty: roundQty(prod.stock_qty - prev.quantity),
    });
  }
  await db.delete(STORES.purchases, id);
  notifyChange(STORES.purchases);
  notifyChange(STORES.batches);
  notifyChange(STORES.products);
}

export async function listLocalTransfers(): Promise<LocalTransfer[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.transfers)) as LocalTransfer[];
  return all.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function processLocalTransfer(input: {
  from_warehouse_id: string;
  to_warehouse_id: string;
  items: Array<{ product_id: string; quantity: number }>;
  note?: string | null;
  user_id?: string;
}): Promise<LocalTransfer> {
  const db = await ensureLocalDB();
  const whs = await listLocalWarehouses();
  const fromW = whs.find((w) => w.id === input.from_warehouse_id);
  const toW = whs.find((w) => w.id === input.to_warehouse_id);
  const now = new Date().toISOString();

  const outItems: LocalTransfer["items"] = [];
  let totalQty = 0;
  let totalCost = 0;

  for (const it of input.items) {
    const qty = roundQty(it.quantity);
    if (qty <= 0) continue;
    const prod = (await db.get(STORES.products, it.product_id)) as LocalProduct | undefined;
    const cost = safeNumber(prod?.cost_price, 0);
    // Deduct from source warehouse batches, add batch to target warehouse
    const batches = (await db.getAll(STORES.batches)) as LocalBatch[];
    let rem = qty;
    let itemCostSum = 0;
    for (const b of batches.filter((x) => x.product_id === it.product_id && x.warehouse_id === input.from_warehouse_id && x.remaining > 0)) {
      if (rem <= 0) break;
      const used = Math.min(b.remaining, rem);
      b.remaining = roundQty(b.remaining - used);
      await db.put(STORES.batches, b);
      itemCostSum += used * b.cost_price;
      rem = roundQty(rem - used);
    }
    if (rem > 0) itemCostSum += rem * cost;

    const unitCost = qty > 0 ? roundMoney(itemCostSum / qty) : cost;
    await db.put(STORES.batches, {
      id: newIdempotencyKey(),
      product_id: it.product_id,
      warehouse_id: input.to_warehouse_id,
      quantity: qty,
      remaining: qty,
      cost_price: unitCost,
      created_at: now,
    } satisfies LocalBatch);

    outItems.push({ product_id: it.product_id, product_name: prod?.name ?? "—", quantity: qty, cost_price: unitCost });
    totalQty += qty;
    totalCost += Math.round(itemCostSum);
  }

  const tr: LocalTransfer = {
    id: newIdempotencyKey(),
    from_warehouse_id: input.from_warehouse_id,
    to_warehouse_id: input.to_warehouse_id,
    from_name: fromW?.name ?? "—",
    to_name: toW?.name ?? "—",
    total_quantity: totalQty,
    total_cost: totalCost,
    note: input.note?.trim() || null,
    items: outItems,
    created_by: input.user_id ?? "local-owner",
    created_at: now,
  };
  await db.put(STORES.transfers, tr);
  await logAudit(db, "transfers", tr.id, "INSERT", null, tr as unknown as Record<string, unknown>);
  notifyChange(STORES.transfers);
  notifyChange(STORES.batches);
  return tr;
}

export async function updateLocalTransferNote(id: string, note: string | null): Promise<void> {
  const db = await ensureLocalDB();
  const tr = (await db.get(STORES.transfers, id)) as LocalTransfer | undefined;
  if (!tr) throw new Error("Transfer topilmadi");
  const next = { ...tr, note: note?.trim() || null };
  await db.put(STORES.transfers, next);
  await logAudit(db, "transfers", id, "UPDATE", tr as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>);
  notifyChange(STORES.transfers);
}

export async function deleteLocalTransfer(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const tr = (await db.get(STORES.transfers, id)) as LocalTransfer | undefined;
  if (!tr) return;
  const allBatches = (await db.getAll(STORES.batches)) as LocalBatch[];
  // Ensure destination warehouse still has transferable remaining stock before reverting
  for (const it of tr.items) {
    const destAvail = allBatches
      .filter((b) => b.warehouse_id === tr.to_warehouse_id && b.product_id === it.product_id && b.remaining > 0)
      .reduce((s, b) => s + b.remaining, 0);
    if (destAvail + 0.001 < roundQty(it.quantity)) {
      throw new Error(`Qabul qiluvchi omborda "${it.product_name}" dan yetarli qoldiq qolmagan (qisman sotilgan) — transferni o'chirib bo'lmaydi.`);
    }
  }
  for (const it of tr.items) {
    let toRemove = roundQty(it.quantity);
    for (const b of allBatches) {
      if (toRemove <= 0) break;
      if (b.warehouse_id === tr.to_warehouse_id && b.product_id === it.product_id && b.remaining > 0) {
        if (b.created_at === tr.created_at || b.remaining >= toRemove) {
          const cut = Math.min(b.remaining, toRemove);
          b.remaining = roundQty(b.remaining - cut);
          await db.put(STORES.batches, b);
          toRemove = roundQty(toRemove - cut);
        }
      }
    }
    if (toRemove > 0) {
      for (const b of allBatches) {
        if (toRemove <= 0) break;
        if (b.warehouse_id === tr.to_warehouse_id && b.product_id === it.product_id && b.remaining > 0) {
          const cut = Math.min(b.remaining, toRemove);
          b.remaining = roundQty(b.remaining - cut);
          await db.put(STORES.batches, b);
          toRemove = roundQty(toRemove - cut);
        }
      }
    }
    await db.put(STORES.batches, {
      id: newIdempotencyKey(),
      product_id: it.product_id,
      warehouse_id: tr.from_warehouse_id,
      quantity: it.quantity,
      remaining: it.quantity,
      cost_price: it.cost_price,
      created_at: new Date().toISOString(),
    } satisfies LocalBatch);
  }
  await db.delete(STORES.transfers, id);
  await logAudit(db, "transfers", id, "DELETE", tr as unknown as Record<string, unknown>, null);
  notifyChange(STORES.transfers);
  notifyChange(STORES.batches);
}

export async function listLocalDamages() {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.damages)) as LocalDamage[];
  return all
    .map((d) => ({
      ...d,
      products: { name: d.product_name },
      warehouses: { name: d.warehouse_name },
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function processLocalDamage(input: {
  warehouse_id: string;
  product_id: string;
  quantity: number;
  reason: string;
  note?: string | null;
  user_id?: string;
}): Promise<LocalDamage> {
  const db = await ensureLocalDB();
  const prod = (await db.get(STORES.products, input.product_id)) as LocalProduct | undefined;
  const wh = (await db.get(STORES.warehouses, input.warehouse_id)) as LocalWarehouse | undefined;
  const qty = roundQty(input.quantity);
  const cost = safeNumber(prod?.cost_price, 0);

  // Deduct FIFO batches in the selected warehouse as well as global stock_qty
  const allBatches = (await db.getAll(STORES.batches)) as LocalBatch[];
  let rem = qty;
  for (const b of allBatches
    .filter((x) => x.product_id === input.product_id && x.warehouse_id === input.warehouse_id && x.remaining > 0)
    .sort((a, b2) => a.created_at.localeCompare(b2.created_at))) {
    if (rem <= 0) break;
    const used = Math.min(b.remaining, rem);
    b.remaining = roundQty(b.remaining - used);
    await db.put(STORES.batches, b);
    rem = roundQty(rem - used);
  }

  if (prod) {
    await db.put(STORES.products, {
      ...prod,
      stock_qty: roundQty(prod.stock_qty - qty),
    });
  }

  const dmg: LocalDamage = {
    id: newIdempotencyKey(),
    warehouse_id: input.warehouse_id,
    warehouse_name: wh?.name ?? "—",
    product_id: input.product_id,
    product_name: prod?.name ?? "—",
    quantity: qty,
    cost_price: cost,
    total_cost: Math.round(qty * cost),
    reason: input.reason,
    note: input.note?.trim() || null,
    created_by: input.user_id ?? "local-owner",
    created_at: new Date().toISOString(),
  };
  await db.put(STORES.damages, dmg);
  notifyChange(STORES.damages);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
  return dmg;
}

export async function deleteLocalDamage(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.damages, id)) as LocalDamage | undefined;
  if (!prev) return;
  const prod = (await db.get(STORES.products, prev.product_id)) as LocalProduct | undefined;
  if (prod) {
    await db.put(STORES.products, { ...prod, stock_qty: roundQty(prod.stock_qty + prev.quantity) });
  }
  await db.put(STORES.batches, {
    id: newIdempotencyKey(),
    product_id: prev.product_id,
    warehouse_id: prev.warehouse_id,
    quantity: prev.quantity,
    remaining: prev.quantity,
    cost_price: prev.cost_price,
    created_at: new Date().toISOString(),
  } satisfies LocalBatch);
  await db.delete(STORES.damages, id);
  notifyChange(STORES.damages);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
}

export async function updateLocalDamage(
  id: string,
  quantity: number,
  reason: string,
  note?: string | null
): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.damages, id)) as LocalDamage | undefined;
  if (!prev) throw new Error("Yozuv topilmadi");
  const nextQty = roundQty(quantity);
  const diff = roundQty(nextQty - prev.quantity);
  const prod = (await db.get(STORES.products, prev.product_id)) as LocalProduct | undefined;
  if (diff > 0) {
    const allBatches = (await db.getAll(STORES.batches)) as LocalBatch[];
    let rem = diff;
    for (const b of allBatches
      .filter((x) => x.product_id === prev.product_id && x.warehouse_id === prev.warehouse_id && x.remaining > 0)
      .sort((a, b2) => a.created_at.localeCompare(b2.created_at))) {
      if (rem <= 0) break;
      const used = Math.min(b.remaining, rem);
      b.remaining = roundQty(b.remaining - used);
      await db.put(STORES.batches, b);
      rem = roundQty(rem - used);
    }
  } else if (diff < 0) {
    const restoreQty = roundQty(-diff);
    await db.put(STORES.batches, {
      id: newIdempotencyKey(),
      product_id: prev.product_id,
      warehouse_id: prev.warehouse_id,
      quantity: restoreQty,
      remaining: restoreQty,
      cost_price: prev.cost_price,
      created_at: new Date().toISOString(),
    } satisfies LocalBatch);
  }
  if (prod && diff !== 0) {
    await db.put(STORES.products, { ...prod, stock_qty: roundQty(prod.stock_qty - diff) });
  }
  await db.put(STORES.damages, {
    ...prev,
    quantity: nextQty,
    total_cost: Math.round(nextQty * prev.cost_price),
    reason,
    note: note?.trim() || null,
  });
  notifyChange(STORES.damages);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
}

export async function listLocalAuditLogs(): Promise<LocalAuditLog[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.audit_logs)) as LocalAuditLog[];
  return all.sort((a, b) => b.changed_at.localeCompare(a.changed_at));
}

// ==================== BACKUP, RESTORE & BULK REPLACE (CLOUD IMPORT) ====================

export interface SavdoProBackupBundle {
  version: "savdopro-local-backup-v1";
  exported_at: string;
  author: "MuzaffarZed";
  data: {
    meta: Array<{ key: string; value: unknown }>;
    branches: LocalBranch[];
    warehouses: LocalWarehouse[];
    products: LocalProduct[];
    batches: LocalBatch[];
    overrides: LocalPricelistOverride[];
    customers: LocalCustomer[];
    shifts: LocalShift[];
    sales: LocalSale[];
    payments: LocalPayment[];
    purchases: LocalPurchase[];
    transfers: LocalTransfer[];
    damages: LocalDamage[];
    customer_prices: LocalCustomerProductPrice[];
    cash_handovers?: LocalCashHandover[];
    expenses?: LocalExpense[];
    returns?: LocalReturn[];
  };
}

export async function exportFullBackup(): Promise<SavdoProBackupBundle> {
  const db = await ensureLocalDB();
  const exportedAt = new Date().toISOString();
  await db.put(STORES.meta, { key: "last_backup_at", value: exportedAt });
  notifyChange(STORES.meta);
  return {
    version: "savdopro-local-backup-v1",
    exported_at: exportedAt,
    author: "MuzaffarZed",
    data: {
      meta: await db.getAll(STORES.meta),
      branches: await db.getAll(STORES.branches),
      warehouses: await db.getAll(STORES.warehouses),
      products: await db.getAll(STORES.products),
      batches: await db.getAll(STORES.batches),
      overrides: await db.getAll(STORES.overrides),
      customers: await db.getAll(STORES.customers),
      shifts: await db.getAll(STORES.shifts),
      sales: await db.getAll(STORES.sales),
      payments: await db.getAll(STORES.payments),
      purchases: await db.getAll(STORES.purchases),
      transfers: await db.getAll(STORES.transfers),
      damages: await db.getAll(STORES.damages),
      customer_prices: await db.getAll(STORES.customer_prices),
      cash_handovers: await db.getAll(STORES.cash_handovers),
      expenses: await db.getAll(STORES.expenses),
      returns: await db.getAll(STORES.returns),
    },
  };
}

export async function restoreFullBackup(bundle: SavdoProBackupBundle, mode: "replace" | "merge" = "merge"): Promise<{ counts: Record<string, number> }> {
  if (!bundle || bundle.version !== "savdopro-local-backup-v1" || !bundle.data) {
    throw new Error("Noto'g'ri zaxira fayl formati");
  }
  const db = await ensureLocalDB();

  const entries: Array<[string, unknown[]]> = [
    [STORES.meta, bundle.data.meta ?? []],
    [STORES.branches, bundle.data.branches ?? []],
    [STORES.warehouses, bundle.data.warehouses ?? []],
    [STORES.products, bundle.data.products ?? []],
    [STORES.batches, bundle.data.batches ?? []],
    [STORES.overrides, bundle.data.overrides ?? []],
    [STORES.customers, bundle.data.customers ?? []],
    [STORES.shifts, bundle.data.shifts ?? []],
    [STORES.sales, bundle.data.sales ?? []],
    [STORES.payments, bundle.data.payments ?? []],
    [STORES.purchases, bundle.data.purchases ?? []],
    [STORES.transfers, bundle.data.transfers ?? []],
    [STORES.damages, bundle.data.damages ?? []],
    [STORES.customer_prices, bundle.data.customer_prices ?? []],
    [STORES.cash_handovers, bundle.data.cash_handovers ?? []],
    [STORES.expenses, bundle.data.expenses ?? []],
    [STORES.returns, bundle.data.returns ?? []],
  ];

  const counts: Record<string, number> = {};
  for (const [storeName, rows] of entries) {
    if (mode === "replace" && storeName !== STORES.meta) {
      await db.clear(storeName);
    }
    for (const row of rows) {
      await db.put(storeName, row);
    }
    counts[storeName] = rows.length;
  }

  await db.put(STORES.meta, { key: "seeded_v1", value: true, at: new Date().toISOString() });
  notifyChange();
  return { counts };
}

export async function getLocalDBStats() {
  const db = await ensureLocalDB();
  const [products, customers, sales, payments, shifts] = await Promise.all([
    listLocalProducts(),
    listLocalCustomers(),
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.shifts) as Promise<LocalShift[]>,
  ]);
  const [lastImport, lastBackupAt] = await Promise.all([
    getLocalMeta<string>("cloud_imported_at"),
    getLocalMeta<string>("last_backup_at"),
  ]);
  return {
    productsCount: products.length,
    pinnedCount: products.filter((p) => p.pinned).length,
    customersCount: customers.length,
    salesCount: sales.filter((s) => s.status === "completed" && !s.deleted_at).length,
    importedSalesCount: sales.filter((s) => s.idempotency_key?.startsWith("imp-sale-")).length,
    paymentsCount: payments.filter((p) => !p.deleted_at).length,
    shiftsCount: shifts.length,
    lastImport: lastImport ?? null,
    lastBackupAt: lastBackupAt ?? null,
  };
}

/**
 * Saytdan ("Saytdan telefonga yuklab olish") aralashib tushgan eski sotuvlar,
 * to'lovlar va mijozlarni tozalab, foydalanuvchining telefonda o'zi qilgan
 * haqiqiy sotuvlari va qarz balanslarini 100% saqlab tiklaydi.
 */
export async function revertCloudImportKeepLocal(): Promise<{
  removedSales: number;
  removedPayments: number;
  removedCustomers: number;
  keptSales: number;
}> {
  const db = await ensureLocalDB();
  const [salesAll, paymentsAll, customersAll, productsAll, purchasesAll, shiftsAll] = await Promise.all([
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
    db.getAll(STORES.products) as Promise<LocalProduct[]>,
    db.getAll(STORES.purchases) as Promise<LocalPurchase[]>,
    db.getAll(STORES.shifts) as Promise<LocalShift[]>,
  ]);

  let removedSales = 0;
  let removedPayments = 0;
  let removedCustomers = 0;

  const keptSales: LocalSale[] = [];
  const keptCustomerIds = new Set<string>();
  const keptShiftIds = new Set<string>();
  const soldQtyByProduct = new Map<string, number>();

  for (const s of salesAll) {
    if (s.idempotency_key?.startsWith("imp-sale-")) {
      await db.delete(STORES.sales, s.id);
      removedSales++;
    } else {
      keptSales.push(s);
      if (s.customer_id) keptCustomerIds.add(s.customer_id);
      if (s.shift_id) keptShiftIds.add(s.shift_id);
      if (s.status === "completed" && !s.deleted_at) {
        for (const it of s.items ?? []) {
          soldQtyByProduct.set(
            it.product_id,
            roundQty((soldQtyByProduct.get(it.product_id) ?? 0) + safeNumber(it.quantity, 0))
          );
        }
      }
    }
  }

  for (const p of paymentsAll) {
    if (p.idempotency_key?.startsWith("imp-pay-")) {
      await db.delete(STORES.payments, p.id);
      removedPayments++;
    } else if (p.customer_id) {
      keptCustomerIds.add(p.customer_id);
    }
  }

  for (const pur of purchasesAll) {
    if (pur.batch_id?.startsWith("imp-pur-")) {
      await db.delete(STORES.purchases, pur.id);
    }
  }

  for (const sh of shiftsAll) {
    if (sh.cashier_name === "Kassir" && !keptShiftIds.has(sh.id)) {
      await db.delete(STORES.shifts, sh.id);
    }
  }

  for (const c of customersAll) {
    const isImportedCustomer = !c.created_by && !c.worker_name;
    if (isImportedCustomer && !keptCustomerIds.has(c.id)) {
      await db.delete(STORES.customers, c.id);
      removedCustomers++;
    } else {
      await recalcCustomerBalance(c.id, db);
    }
  }

  for (const pr of productsAll) {
    const nextSold = soldQtyByProduct.get(pr.id) ?? 0;
    if (pr.sold_qty !== nextSold) {
      await db.put(STORES.products, { ...pr, sold_qty: nextSold });
    }
  }

  await db.delete(STORES.meta, "cloud_imported_at");
  notifyChange();

  return {
    removedSales,
    removedPayments,
    removedCustomers,
    keptSales: keptSales.filter((s) => s.status === "completed" && !s.deleted_at).length,
  };
}

// ==================== MULTI-WORKER SYNC OUTBOX & CATALOG MERGE ====================

export async function getSyncedKeysMap(): Promise<Record<string, string>> {
  const map = await getLocalMeta<Record<string, string>>("synced_keys_v1");
  return map && typeof map === "object" ? map : {};
}

export async function markSyncKeysDone(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const db = await ensureLocalDB();
  const prev = await getSyncedKeysMap();
  const now = new Date().toISOString();
  const next = { ...prev };
  for (const k of keys) {
    if (k) next[k] = now;
  }
  await db.put(STORES.meta, { key: "synced_keys_v1", value: next, updated_at: now });
  notifyChange("sync_meta");
}

export async function clearSyncedKeysMap(): Promise<void> {
  const db = await ensureLocalDB();
  await db.put(STORES.meta, { key: "synced_keys_v1", value: {}, updated_at: new Date().toISOString() });
  notifyChange("sync_meta");
}

export function buildProductSyncKey(p: LocalProduct): string {
  return `prod:${p.id}:${p.updated_at || p.created_at || ""}:${p.name}:${p.sell_price}:${p.cost_price}:${p.sort_order ?? ""}:${p.pinned ? 1 : 0}:${p.in_chart ? 1 : 0}:${p.deleted_at || "a"}`;
}

export function buildCustomerSyncKey(c: LocalCustomer): string {
  return `cust:${c.id}:${c.updated_at || c.created_at}:${c.name}:${c.phone || ""}:${c.latitude ?? ""}:${c.longitude ?? ""}:${c.image_url?.length ?? 0}:${c.credit_limit ?? 0}:${c.debt_promise_date || ""}:${c.pinned ? 1 : 0}:${c.deleted_at || "a"}`;
}

export function buildExpenseSyncKey(e: LocalExpense): string {
  return `exp:${e.idempotency_key || e.id}:${e.amount}:${e.scope}:${e.deleted_at || "a"}`;
}

export function buildReturnSyncKey(r: LocalReturn): string {
  return `ret:${r.idempotency_key || r.id}:${r.total_return}:${r.refund_method}:${r.deleted_at || "a"}`;
}

export function buildHandoverSyncKey(h: LocalCashHandover): string {
  return `hand:${h.idempotency_key || h.id}:${h.amount}:${h.handover_type}:${h.deleted_at || "a"}`;
}

export async function getSyncOutboxPayload(includeAll = false): Promise<{
  config: SyncNetworkConfig;
  products: LocalProduct[];
  customers: LocalCustomer[];
  sales: LocalSale[];
  payments: LocalPayment[];
  expenses: LocalExpense[];
  returns: LocalReturn[];
  cashHandovers: LocalCashHandover[];
  pendingCount: number;
}> {
  const db = await ensureLocalDB();
  const [config, syncedMap, productsAll, customersAll, salesAll, paymentsAll, expensesAll, returnsAll, handoversAll] =
    await Promise.all([
      readSyncConfigInternal(db),
      getSyncedKeysMap(),
      db.getAll(STORES.products) as Promise<LocalProduct[]>,
      db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
      db.getAll(STORES.sales) as Promise<LocalSale[]>,
      db.getAll(STORES.payments) as Promise<LocalPayment[]>,
      db.getAll(STORES.expenses) as Promise<LocalExpense[]>,
      db.getAll(STORES.returns) as Promise<LocalReturn[]>,
      db.getAll(STORES.cash_handovers) as Promise<LocalCashHandover[]>,
    ]);

  const unsyncedProducts = productsAll.filter((p) => includeAll || !syncedMap[buildProductSyncKey(p)]);
  const unsyncedCustomers = customersAll.filter((c) => includeAll || !syncedMap[buildCustomerSyncKey(c)]);

  const unsyncedSales = salesAll.filter((s) => {
    const k = `sale:${s.idempotency_key || s.id}:${s.status}:${s.deleted_at || "a"}:${s.total_sale}:${s.amount_paid}`;
    return includeAll || !syncedMap[k];
  });

  const unsyncedPayments = paymentsAll.filter((p) => {
    if (p.sale_id) return false;
    const k = `pay:${p.idempotency_key || p.id}:${p.amount}:${p.method}:${p.deleted_at || "a"}`;
    return includeAll || !syncedMap[k];
  });

  const saleLinkedPayments = paymentsAll.filter((p) => {
    if (!p.sale_id) return false;
    const k = `pay:${p.idempotency_key || p.id}:${p.amount}:${p.method}:${p.deleted_at || "a"}`;
    return includeAll || !syncedMap[k];
  });

  const unsyncedExpenses = expensesAll.filter((e) => includeAll || !syncedMap[buildExpenseSyncKey(e)]);
  const unsyncedReturns = returnsAll.filter((r) => includeAll || !syncedMap[buildReturnSyncKey(r)]);
  const unsyncedHandovers = handoversAll.filter((h) => includeAll || !syncedMap[buildHandoverSyncKey(h)]);

  return {
    config,
    products: unsyncedProducts,
    customers: unsyncedCustomers,
    sales: unsyncedSales,
    payments: [...unsyncedPayments, ...saleLinkedPayments],
    expenses: unsyncedExpenses,
    returns: unsyncedReturns,
    cashHandovers: unsyncedHandovers,
    pendingCount:
      unsyncedSales.length +
      unsyncedPayments.length +
      unsyncedExpenses.length +
      unsyncedReturns.length +
      unsyncedHandovers.length,
  };
}

export async function applySyncedCatalogFromServer(payload: {
  products?: Array<Partial<LocalProduct> & { updated_at?: string | null }>;
  customers?: Partial<LocalCustomer>[];
  sales?: Partial<LocalSale>[];
  payments?: Partial<LocalPayment>[];
  expenses?: Partial<LocalExpense>[];
  returns?: Partial<LocalReturn>[];
  cashHandovers?: Partial<LocalCashHandover>[];
  deletedProductIds?: string[];
  deletedCustomerIds?: string[];
  rolledBackSaleIds?: string[];
  deletedPaymentIds?: string[];
  deletedExpenseIds?: string[];
  deletedReturnIds?: string[];
  deletedHandoverIds?: string[];
  syncCustomerBalances?: boolean;
  onlyWorkerId?: string | null;
  onlyDeviceId?: string | null;
}): Promise<{ productsMerged: number; customersMerged: number; salesMerged: number; paymentsMerged: number }> {
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  let productsMerged = 0;
  let customersMerged = 0;
  let salesMerged = 0;
  let paymentsMerged = 0;

  const [
    existingProducts,
    existingCustomers,
    syncedMap,
    salesAll,
    paymentsAll,
    returnsAll,
    expensesAll,
    handoversAll,
  ] = await Promise.all([
    db.getAll(STORES.products) as Promise<LocalProduct[]>,
    db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
    getSyncedKeysMap(),
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
    db.getAll(STORES.returns) as Promise<LocalReturn[]>,
    db.getAll(STORES.expenses) as Promise<LocalExpense[]>,
    db.getAll(STORES.cash_handovers) as Promise<LocalCashHandover[]>,
  ]);

  // Apply remote soft-deletes (tombstones) cleanly across devices
  const delProdSet = new Set(payload.deletedProductIds ?? []);
  for (const p of existingProducts) {
    if (delProdSet.has(p.id) && !p.deleted_at) {
      await db.put(STORES.products, { ...p, deleted_at: now });
      productsMerged += 1;
    }
  }
  const delCustSet = new Set(payload.deletedCustomerIds ?? []);
  for (const c of existingCustomers) {
    if (delCustSet.has(c.id) && !c.deleted_at) {
      await db.put(STORES.customers, { ...c, deleted_at: now });
      customersMerged += 1;
    }
  }

  // Identify local un-pushed products & customers so server pull never clobbers fresh local edits!
  const dirtyProductIds = new Set<string>();
  for (const p of existingProducts) {
    if (!syncedMap[buildProductSyncKey(p)]) dirtyProductIds.add(p.id);
  }
  const dirtyCustomerIds = new Set<string>();
  for (const c of existingCustomers) {
    if (!syncedMap[buildCustomerSyncKey(c)]) dirtyCustomerIds.add(c.id);
  }
  for (const s of salesAll) {
    const k = `sale:${s.idempotency_key || s.id}:${s.status}:${s.deleted_at || "a"}:${s.total_sale}:${s.amount_paid}`;
    if (!syncedMap[k] && s.customer_id) dirtyCustomerIds.add(s.customer_id);
  }
  for (const p of paymentsAll) {
    const k = `pay:${p.idempotency_key || p.id}:${p.amount}:${p.method}:${p.deleted_at || "a"}`;
    if (!syncedMap[k] && p.customer_id) dirtyCustomerIds.add(p.customer_id);
  }
  for (const r of returnsAll) {
    if (!syncedMap[buildReturnSyncKey(r)] && r.customer_id) dirtyCustomerIds.add(r.customer_id);
  }

  const prodById = new Map(existingProducts.map((p) => [p.id, p]));
  const prodByName = new Map(
    existingProducts.filter((p) => !p.deleted_at).map((p) => [p.name.trim().toLowerCase(), p])
  );
  const custById = new Map(existingCustomers.map((c) => [c.id, c]));
  const custByName = new Map(
    existingCustomers.filter((c) => !c.deleted_at).map((c) => [c.name.trim().toLowerCase(), c])
  );

  if (Array.isArray(payload.products)) {
    for (const rp of payload.products) {
      if (!rp?.id || !rp.name) continue;
      const norm = rp.name.trim().toLowerCase();
      const existing = prodById.get(rp.id) ?? prodByName.get(norm);
      if (!existing) {
        const created: LocalProduct = {
          id: rp.id,
          name: rp.name.trim(),
          category: rp.category ?? null,
          barcode: rp.barcode ?? null,
          unit: rp.unit ?? "dona",
          sell_price: safeNumber(rp.sell_price, 0),
          cost_price: safeNumber(rp.cost_price, 0),
          stock_qty: safeNumber(rp.stock_qty, 0),
          sold_qty: safeNumber(rp.sold_qty, 0),
          pinned: rp.pinned ?? true,
          in_chart: rp.in_chart ?? true,
          sort_order: rp.sort_order,
          updated_at: rp.updated_at ?? now,
          price_updated_at: rp.price_updated_at ?? rp.updated_at ?? now,
          created_at: rp.created_at ?? now,
          deleted_at: rp.deleted_at ?? null,
        };
        await db.put(STORES.products, created);
        prodById.set(created.id, created);
        prodByName.set(norm, created);
        productsMerged += 1;
      } else {
        // Hech qachon hali bulutga chiqmagan mahalliy narx/tovar o'zgarishini serverdagi eski narx bilan ustidan yozmaymiz!
        if (dirtyProductIds.has(existing.id)) continue;
        if (existing.updated_at && rp.updated_at && existing.updated_at > rp.updated_at) continue;

        const nextSell = rp.sell_price !== undefined ? safeNumber(rp.sell_price, existing.sell_price) : existing.sell_price;
        const nextCost = rp.cost_price !== undefined ? safeNumber(rp.cost_price, existing.cost_price) : existing.cost_price;
        const nextOrder = rp.sort_order ?? existing.sort_order;
        const nextName = rp.name ? rp.name.trim() : existing.name;
        const nextCategory = rp.category !== undefined ? rp.category : existing.category;
        const nextUnit = rp.unit !== undefined ? (rp.unit || existing.unit) : existing.unit;
        const nextPinned = rp.pinned !== undefined ? rp.pinned : existing.pinned;
        const nextInChart = rp.in_chart !== undefined ? rp.in_chart : existing.in_chart;
        const metaChanged =
          nextName !== existing.name ||
          nextCategory !== existing.category ||
          nextUnit !== existing.unit ||
          nextPinned !== existing.pinned ||
          nextInChart !== existing.in_chart;

        if (
          nextSell !== existing.sell_price ||
          nextCost !== existing.cost_price ||
          nextOrder !== existing.sort_order ||
          metaChanged
        ) {
          const remoteTs = rp.updated_at || now;
          const updated: LocalProduct = {
            ...existing,
            name: nextName,
            category: nextCategory,
            unit: nextUnit,
            sell_price: nextSell,
            cost_price: nextCost,
            sort_order: nextOrder,
            pinned: nextPinned,
            in_chart: nextInChart,
            updated_at: remoteTs,
            price_updated_at:
              nextSell !== existing.sell_price
                ? rp.price_updated_at || remoteTs
                : existing.price_updated_at ?? rp.price_updated_at ?? null,
          };
          await db.put(STORES.products, updated);
          if (nextSell !== existing.sell_price) {
            await db.put(STORES.overrides, {
              product_id: existing.id,
              price: nextSell,
              updated_at: remoteTs,
            } satisfies LocalPricelistOverride);
          }
          productsMerged += 1;
        }
      }
    }
  }

  if (Array.isArray(payload.customers)) {
    const completedSalesByCust = new Map<string, LocalSale[]>();
    for (const s of salesAll) {
      if (s.customer_id && s.status === "completed") {
        const arr = completedSalesByCust.get(s.customer_id) ?? [];
        arr.push(s);
        completedSalesByCust.set(s.customer_id, arr);
      }
    }
    const debtPaysByCust = new Map<string, LocalPayment[]>();
    for (const p of paymentsAll) {
      if (p.customer_id && !p.sale_id) {
        const arr = debtPaysByCust.get(p.customer_id) ?? [];
        arr.push(p);
        debtPaysByCust.set(p.customer_id, arr);
      }
    }
    const debtReturnsByCust = new Map<string, LocalReturn[]>();
    for (const r of returnsAll) {
      if (r.customer_id && r.refund_method === "debt_reduce" && !r.deleted_at) {
        const arr = debtReturnsByCust.get(r.customer_id) ?? [];
        arr.push(r);
        debtReturnsByCust.set(r.customer_id, arr);
      }
    }

    for (const rc of payload.customers) {
      if (!rc?.id || !rc.name) continue;
      const norm = rc.name.trim().toLowerCase();
      const existing = custById.get(rc.id) ?? custByName.get(norm);
      if (!existing) {
        const remoteBal = safeNumber(rc.balance, 0);
        const opBal = safeNumber(rc.opening_balance, 0);
        const created: LocalCustomer = {
          id: rc.id,
          name: rc.name.trim(),
          phone: rc.phone ?? null,
          address: rc.address ?? null,
          latitude: rc.latitude ?? null,
          longitude: rc.longitude ?? null,
          image_url: rc.image_url ?? null,
          branch_id: rc.branch_id ?? null,
          balance: remoteBal,
          opening_balance: opBal,
          external_balance_offset: roundMoney(remoteBal - opBal),
          credit_limit: safeNumber(rc.credit_limit, 0),
          pinned: rc.pinned ?? false,
          debt_promise_date: rc.debt_promise_date ?? null,
          debt_promise_note: rc.debt_promise_note ?? null,
          created_by: rc.created_by ?? null,
          worker_name: rc.worker_name ?? null,
          created_at: rc.created_at ?? now,
          updated_at: rc.updated_at ?? now,
          deleted_at: rc.deleted_at ?? null,
        };
        await db.put(STORES.customers, created);
        custById.set(created.id, created);
        custByName.set(norm, created);
        customersMerged += 1;
      } else {
        const shouldSyncBal =
          payload.syncCustomerBalances !== false &&
          rc.balance !== undefined &&
          !dirtyCustomerIds.has(existing.id) &&
          Math.abs(roundMoney(existing.balance) - roundMoney(rc.balance)) > 0.01;
        const needPhone = !existing.phone && !!rc.phone;
        const needAddr = !existing.address && !!rc.address;
        const needLat = existing.latitude == null && rc.latitude != null;
        const needLng = existing.longitude == null && rc.longitude != null;
        const needImg = !existing.image_url && !!rc.image_url;
        const needLimit = !(existing.credit_limit > 0) && safeNumber(rc.credit_limit, 0) > 0;
        const needPromise = !existing.debt_promise_date && !!rc.debt_promise_date;
        const remoteNewer =
          !dirtyCustomerIds.has(existing.id) &&
          !!rc.updated_at &&
          !!existing.updated_at &&
          String(rc.updated_at) > String(existing.updated_at);
        const needRemoteUpdate =
          remoteNewer &&
          (rc.name !== existing.name ||
            (rc.phone ?? null) !== existing.phone ||
            (rc.address ?? null) !== existing.address ||
            (rc.latitude ?? null) !== existing.latitude ||
            (rc.longitude ?? null) !== existing.longitude ||
            (rc.image_url ?? null) !== existing.image_url ||
            (rc.debt_promise_date ?? null) !== (existing.debt_promise_date ?? null) ||
            (rc.debt_promise_note ?? null) !== (existing.debt_promise_note ?? null) ||
            safeNumber(rc.credit_limit, existing.credit_limit) !== existing.credit_limit);

        if (shouldSyncBal || needPhone || needAddr || needLat || needLng || needImg || needLimit || needPromise || needRemoteUpdate) {
          const localOnlyBal = computeCustomerBalance({
            opening_balance: existing.opening_balance,
            completedSales: completedSalesByCust.get(existing.id) ?? [],
            debtOnlyPayments: debtPaysByCust.get(existing.id) ?? [],
            debtReduceReturns: debtReturnsByCust.get(existing.id) ?? [],
          });
          const serverBal = roundMoney(rc.balance);
          const updated: LocalCustomer = {
            ...existing,
            name: remoteNewer && rc.name ? rc.name.trim() : existing.name,
            phone: remoteNewer ? (rc.phone ?? existing.phone ?? null) : (existing.phone ?? rc.phone ?? null),
            address: remoteNewer ? (rc.address ?? existing.address ?? null) : (existing.address ?? rc.address ?? null),
            latitude: remoteNewer ? (rc.latitude ?? existing.latitude ?? null) : (existing.latitude ?? rc.latitude ?? null),
            longitude: remoteNewer ? (rc.longitude ?? existing.longitude ?? null) : (existing.longitude ?? rc.longitude ?? null),
            image_url: remoteNewer ? (rc.image_url ?? existing.image_url ?? null) : (existing.image_url ?? rc.image_url ?? null),
            debt_promise_date: remoteNewer
              ? (rc.debt_promise_date ?? null)
              : (existing.debt_promise_date ?? rc.debt_promise_date ?? null),
            debt_promise_note: remoteNewer
              ? (rc.debt_promise_note ?? null)
              : (existing.debt_promise_note ?? rc.debt_promise_note ?? null),
            credit_limit: remoteNewer
              ? safeNumber(rc.credit_limit, existing.credit_limit)
              : existing.credit_limit > 0
                ? existing.credit_limit
                : safeNumber(rc.credit_limit, 0),
            updated_at: rc.updated_at ?? existing.updated_at ?? now,
            ...(shouldSyncBal
              ? {
                  balance: serverBal,
                  external_balance_offset: roundMoney(serverBal - localOnlyBal),
                }
              : {}),
          };
          await db.put(STORES.customers, updated);
          customersMerged += 1;
        }
      }
    }
  }

  const rolledSaleSet = new Set(payload.rolledBackSaleIds ?? []);
  const delPaySet = new Set(payload.deletedPaymentIds ?? []);
  const delExpSet = new Set(payload.deletedExpenseIds ?? []);
  const delRetSet = new Set(payload.deletedReturnIds ?? []);
  const delHandSet = new Set(payload.deletedHandoverIds ?? []);

  const hasTxPayload =
    (Array.isArray(payload.sales) && payload.sales.length > 0) ||
    (Array.isArray(payload.payments) && payload.payments.length > 0) ||
    (Array.isArray(payload.expenses) && payload.expenses.length > 0) ||
    (Array.isArray(payload.returns) && payload.returns.length > 0) ||
    (Array.isArray(payload.cashHandovers) && payload.cashHandovers.length > 0) ||
    rolledSaleSet.size > 0 ||
    delPaySet.size > 0 ||
    delExpSet.size > 0 ||
    delRetSet.size > 0 ||
    delHandSet.size > 0;

  // Merge synced sales, payments, expenses, returns, handovers
  if (hasTxPayload) {
    const existingSaleByKey = new Map<string, LocalSale>();
    const existingSaleById = new Map<string, LocalSale>();
    for (const s of salesAll) {
      existingSaleById.set(s.id, s);
      existingSaleByKey.set(s.idempotency_key || s.id, s);
    }
    const existingPayByKey = new Map<string, LocalPayment>();
    const existingPayById = new Map<string, LocalPayment>();
    for (const p of paymentsAll) {
      existingPayById.set(p.id, p);
      existingPayByKey.set(p.idempotency_key || p.id, p);
    }
    const existingExpByKey = new Map(expensesAll.map((e) => [e.idempotency_key || e.id, e]));
    const existingExpById = new Map(expensesAll.map((e) => [e.id, e]));
    const existingRetByKey = new Map(returnsAll.map((r) => [r.idempotency_key || r.id, r]));
    const existingRetById = new Map(returnsAll.map((r) => [r.id, r]));
    const existingHandById = new Map(handoversAll.map((h) => [h.idempotency_key || h.id, h]));

    const newSyncKeys: string[] = [];
    const touchedCustomers = new Set<string>();
    let expensesMerged = 0;
    let returnsMerged = 0;

    for (const s of salesAll) {
      const k = s.idempotency_key || s.id;
      if ((rolledSaleSet.has(s.id) || rolledSaleSet.has(k)) && s.status !== "rolled_back") {
        const nextS = { ...s, status: "rolled_back" as const };
        await db.put(STORES.sales, nextS);
        newSyncKeys.push(`sale:${k}:rolled_back:${nextS.deleted_at || "a"}:${nextS.total_sale}:${nextS.amount_paid}`);
        if (nextS.customer_id) touchedCustomers.add(nextS.customer_id);
        salesMerged += 1;
      }
    }

    for (const p of paymentsAll) {
      const k = p.idempotency_key || p.id;
      if ((delPaySet.has(p.id) || delPaySet.has(k)) && !p.deleted_at) {
        const nextP = { ...p, deleted_at: now };
        await db.put(STORES.payments, nextP);
        newSyncKeys.push(`pay:${k}:${nextP.amount}:${nextP.method}:${nextP.deleted_at}`);
        if (nextP.customer_id) touchedCustomers.add(nextP.customer_id);
        paymentsMerged += 1;
      }
    }

    if (Array.isArray(payload.sales)) {
      for (const rs of payload.sales) {
        if (payload.onlyWorkerId) {
          const rwId = rs.worker_id || rs.created_by || "";
          const rdId = rs.device_id || "";
          if (rwId !== payload.onlyWorkerId && (!payload.onlyDeviceId || rdId !== payload.onlyDeviceId)) {
            continue;
          }
        }
        const sid = String(rs.id || "").trim();
        const idem = String(rs.idempotency_key || sid).trim();
        if (!sid && !idem) continue;
        const existing = existingSaleById.get(sid) ?? existingSaleByKey.get(idem);
        if (existing) {
          const nextStatus = rs.status === "rolled_back" ? "rolled_back" : existing.status;
          const nextCustId = rs.customer_id ?? existing.customer_id;
          const nextCustName = rs.customer_name ?? existing.customer_name;
          const nextTotal = rs.total_sale !== undefined ? safeNumber(rs.total_sale, existing.total_sale) : existing.total_sale;
          const nextPaid = rs.amount_paid !== undefined ? safeNumber(rs.amount_paid, existing.amount_paid) : existing.amount_paid;
          const changed =
            nextStatus !== existing.status ||
            nextCustId !== existing.customer_id ||
            nextTotal !== existing.total_sale ||
            nextPaid !== existing.amount_paid;
          const localKey = `sale:${existing.idempotency_key || existing.id}:${existing.status}:${existing.deleted_at || "a"}:${existing.total_sale}:${existing.amount_paid}`;
          if (changed && syncedMap[localKey]) {
            const updatedSale: LocalSale = {
              ...existing,
              status: nextStatus,
              customer_id: nextCustId,
              customer_name: nextCustName,
              subtotal: rs.subtotal !== undefined ? safeNumber(rs.subtotal, existing.subtotal) : existing.subtotal,
              discount_amount:
                rs.discount_amount !== undefined ? safeNumber(rs.discount_amount, existing.discount_amount) : existing.discount_amount,
              total_sale: nextTotal,
              amount_paid: nextPaid,
              remaining_debt:
                rs.remaining_debt !== undefined ? safeNumber(rs.remaining_debt, existing.remaining_debt) : existing.remaining_debt,
              cash_paid: rs.cash_paid !== undefined ? safeNumber(rs.cash_paid, existing.cash_paid) : existing.cash_paid,
              click_paid: rs.click_paid !== undefined ? safeNumber(rs.click_paid, existing.click_paid) : existing.click_paid,
              payment_method: (rs.payment_method as LocalSale["payment_method"]) || existing.payment_method,
              deleted_at: rs.deleted_at ?? existing.deleted_at ?? null,
            };
            await db.put(STORES.sales, updatedSale);
            newSyncKeys.push(
              `sale:${updatedSale.idempotency_key}:${updatedSale.status}:${updatedSale.deleted_at || "a"}:${updatedSale.total_sale}:${updatedSale.amount_paid}`
            );
            if (existing.customer_id) touchedCustomers.add(existing.customer_id);
            if (updatedSale.customer_id) touchedCustomers.add(updatedSale.customer_id);
            salesMerged += 1;
          }
          continue;
        }
        if (rs.deleted_at) continue;
        const saleObj: LocalSale = {
          id: sid || idem,
          branch_id: rs.branch_id ?? null,
          warehouse_id: rs.warehouse_id ?? null,
          customer_id: rs.customer_id ?? null,
          customer_name: rs.customer_name ?? null,
          branch_name: rs.branch_name ?? null,
          warehouse_name: rs.warehouse_name ?? null,
          subtotal: safeNumber(rs.subtotal, safeNumber(rs.total_sale, 0)),
          discount_amount: safeNumber(rs.discount_amount, 0),
          total_sale: safeNumber(rs.total_sale, 0),
          total_cost: safeNumber(rs.total_cost, 0),
          profit: safeNumber(rs.profit, 0),
          amount_paid: safeNumber(rs.amount_paid, 0),
          remaining_debt: safeNumber(rs.remaining_debt, 0),
          payment_method: (rs.payment_method as LocalSale["payment_method"]) || "cash",
          cash_paid: safeNumber(rs.cash_paid, 0),
          click_paid: safeNumber(rs.click_paid, 0),
          status: rs.status === "rolled_back" ? "rolled_back" : "completed",
          created_by: rs.created_by || "sync-server",
          cashier_name: rs.cashier_name || (rs as { worker_name?: string }).worker_name || "Sotuvchi",
          worker_id: rs.worker_id ?? null,
          device_id: rs.device_id ?? null,
          shift_id: rs.shift_id ?? null,
          note: rs.note ?? null,
          items: Array.isArray(rs.items) ? rs.items : [],
          created_at: rs.created_at || now,
          idempotency_key: idem || sid,
          deleted_at: rs.deleted_at ?? null,
        };
        await db.put(STORES.sales, saleObj);
        newSyncKeys.push(
          `sale:${saleObj.idempotency_key}:${saleObj.status}:${saleObj.deleted_at || "a"}:${saleObj.total_sale}:${saleObj.amount_paid}`
        );
        if (saleObj.customer_id) touchedCustomers.add(saleObj.customer_id);
        salesMerged += 1;
      }
    }

    if (Array.isArray(payload.payments)) {
      for (const rp of payload.payments) {
        if (payload.onlyWorkerId) {
          const rwId = rp.worker_id || rp.created_by || "";
          const rdId = rp.device_id || "";
          if (rwId !== payload.onlyWorkerId && (!payload.onlyDeviceId || rdId !== payload.onlyDeviceId)) {
            continue;
          }
        }
        const pid = String(rp.id || "").trim();
        const idem = String(rp.idempotency_key || pid).trim();
        if (!pid && !idem) continue;
        const existingPay = existingPayById.get(pid) ?? existingPayByKey.get(idem);
        if (existingPay) {
          if (rp.deleted_at && !existingPay.deleted_at) {
            const nextPay = { ...existingPay, deleted_at: rp.deleted_at };
            await db.put(STORES.payments, nextPay);
            newSyncKeys.push(
              `pay:${nextPay.idempotency_key}:${nextPay.amount}:${nextPay.method}:${nextPay.deleted_at || "a"}`
            );
            if (nextPay.customer_id) touchedCustomers.add(nextPay.customer_id);
            paymentsMerged += 1;
          }
          continue;
        }
        if (rp.deleted_at) continue;
        const payObj: LocalPayment = {
          id: pid || idem,
          sale_id: rp.sale_id ?? null,
          customer_id: rp.customer_id ?? null,
          customer_name: rp.customer_name ?? null,
          branch_id: rp.branch_id ?? null,
          shift_id: rp.shift_id ?? null,
          amount: safeNumber(rp.amount, 0),
          method: rp.method === "click" ? "click" : "cash",
          note: rp.note ?? null,
          created_by: rp.created_by || "sync-server",
          worker_id: rp.worker_id ?? null,
          worker_name: rp.worker_name ?? null,
          device_id: rp.device_id ?? null,
          created_at: rp.created_at || now,
          idempotency_key: idem || pid,
          deleted_at: rp.deleted_at ?? null,
        };
        await db.put(STORES.payments, payObj);
        newSyncKeys.push(
          `pay:${payObj.idempotency_key}:${payObj.amount}:${payObj.method}:${payObj.deleted_at || "a"}`
        );
        if (payObj.customer_id) touchedCustomers.add(payObj.customer_id);
        paymentsMerged += 1;
      }
    }

    if (Array.isArray(payload.expenses)) {
      for (const re of payload.expenses) {
        if (payload.onlyWorkerId) {
          const rwId = re.worker_id || "";
          if (rwId !== payload.onlyWorkerId) continue;
        }
        const eid = String(re.id || "").trim();
        const idem = String(re.idempotency_key || eid).trim();
        if (!eid && !idem) continue;
        const existingExp = existingExpById.get(eid) ?? existingExpByKey.get(idem);
        if (existingExp) {
          if (re.deleted_at && !existingExp.deleted_at) {
            const nextExp = { ...existingExp, deleted_at: re.deleted_at };
            await db.put(STORES.expenses, nextExp);
            newSyncKeys.push(buildExpenseSyncKey(nextExp));
            expensesMerged += 1;
          }
          continue;
        }
        if (re.deleted_at) continue;
        const expObj: LocalExpense = {
          id: eid || idem,
          scope: re.scope === "personal" ? "personal" : "company",
          category: re.category || "Rasxod",
          amount: safeNumber(re.amount, 0),
          note: re.note ?? null,
          worker_id: re.worker_id || "local-owner",
          worker_name: re.worker_name || "Ishchi",
          branch_id: re.branch_id ?? null,
          shift_id: re.shift_id ?? null,
          created_at: re.created_at || now,
          deleted_at: null,
          idempotency_key: idem || eid,
        };
        await db.put(STORES.expenses, expObj);
        newSyncKeys.push(buildExpenseSyncKey(expObj));
        expensesMerged += 1;
      }
    }

    for (const e of expensesAll) {
      const k = e.idempotency_key || e.id;
      if ((delExpSet.has(e.id) || delExpSet.has(k)) && !e.deleted_at) {
        const nextE = { ...e, deleted_at: now };
        await db.put(STORES.expenses, nextE);
        newSyncKeys.push(buildExpenseSyncKey(nextE));
        expensesMerged += 1;
      }
    }

    if (Array.isArray(payload.returns)) {
      for (const rr of payload.returns) {
        if (payload.onlyWorkerId) {
          const rwId = rr.worker_id || "";
          if (rwId !== payload.onlyWorkerId) continue;
        }
        const rid = String(rr.id || "").trim();
        const idem = String(rr.idempotency_key || rid).trim();
        if (!rid && !idem) continue;
        const existingRet = existingRetById.get(rid) ?? existingRetByKey.get(idem);
        if (existingRet) {
          if (rr.deleted_at && !existingRet.deleted_at) {
            const nextRet = { ...existingRet, deleted_at: rr.deleted_at };
            await db.put(STORES.returns, nextRet);
            newSyncKeys.push(buildReturnSyncKey(nextRet));
            if (nextRet.customer_id) touchedCustomers.add(nextRet.customer_id);
            returnsMerged += 1;
          }
          continue;
        }
        if (rr.deleted_at) continue;
        const retObj: LocalReturn = {
          id: rid || idem,
          customer_id: rr.customer_id || "",
          customer_name: rr.customer_name || "Mijoz",
          refund_method: rr.refund_method === "cash_refund" ? "cash_refund" : "debt_reduce",
          items: Array.isArray(rr.items) ? rr.items : [],
          total_return: safeNumber(rr.total_return, 0),
          note: rr.note ?? null,
          worker_id: rr.worker_id || "local-owner",
          worker_name: rr.worker_name || "Ishchi",
          warehouse_id: rr.warehouse_id ?? null,
          branch_id: rr.branch_id ?? null,
          shift_id: rr.shift_id ?? null,
          created_at: rr.created_at || now,
          deleted_at: null,
          idempotency_key: idem || rid,
        };
        await db.put(STORES.returns, retObj);
        newSyncKeys.push(buildReturnSyncKey(retObj));
        if (retObj.customer_id) touchedCustomers.add(retObj.customer_id);
        returnsMerged += 1;
      }
    }

    for (const r of returnsAll) {
      const k = r.idempotency_key || r.id;
      if ((delRetSet.has(r.id) || delRetSet.has(k)) && !r.deleted_at) {
        const nextR = { ...r, deleted_at: now };
        await db.put(STORES.returns, nextR);
        newSyncKeys.push(buildReturnSyncKey(nextR));
        if (nextR.customer_id) touchedCustomers.add(nextR.customer_id);
        returnsMerged += 1;
      }
    }

    if (Array.isArray(payload.cashHandovers)) {
      for (const rh of payload.cashHandovers) {
        const hid = String(rh.id || "").trim();
        const idem = String(rh.idempotency_key || hid).trim();
        if (!hid && !idem) continue;
        const existingHand = existingHandById.get(idem) ?? handoversAll.find((h) => h.id === hid);
        if (existingHand) {
          if (rh.deleted_at && !existingHand.deleted_at) {
            const nextH = { ...existingHand, deleted_at: rh.deleted_at };
            await db.put(STORES.cash_handovers, nextH);
            newSyncKeys.push(buildHandoverSyncKey(nextH));
          }
          continue;
        }
        if (rh.deleted_at) continue;
        const handObj: LocalCashHandover = {
          id: hid || idem,
          worker_id: rh.worker_id || "local-owner",
          worker_name: rh.worker_name || "Ishchi",
          amount: safeNumber(rh.amount, 0),
          handover_type: rh.handover_type === "click" ? "click" : "cash",
          note: rh.note ?? null,
          confirmed_by: rh.confirmed_by || "Boshliq",
          created_at: rh.created_at || now,
          deleted_at: null,
          idempotency_key: idem || hid,
        };
        await db.put(STORES.cash_handovers, handObj);
        newSyncKeys.push(buildHandoverSyncKey(handObj));
      }
    }

    for (const h of handoversAll) {
      const k = h.idempotency_key || h.id;
      if ((delHandSet.has(h.id) || delHandSet.has(k)) && !h.deleted_at) {
        const nextH = { ...h, deleted_at: now };
        await db.put(STORES.cash_handovers, nextH);
        newSyncKeys.push(buildHandoverSyncKey(nextH));
      }
    }

    if (newSyncKeys.length > 0) {
      await markSyncKeysDone(newSyncKeys);
    }

    if (expensesMerged > 0) notifyChange(STORES.expenses);
    if (returnsMerged > 0) notifyChange(STORES.returns);

    // Re-align external_balance_offset for customers whose local ledger just absorbed server transactions
    if (touchedCustomers.size > 0) {
      const [freshSales, freshPays, freshCusts, freshReturns] = await Promise.all([
        db.getAll(STORES.sales) as Promise<LocalSale[]>,
        db.getAll(STORES.payments) as Promise<LocalPayment[]>,
        db.getAll(STORES.customers) as Promise<LocalCustomer[]>,
        db.getAll(STORES.returns) as Promise<LocalReturn[]>,
      ]);
      for (const cid of touchedCustomers) {
        const cust = freshCusts.find((c) => c.id === cid);
        if (!cust) continue;
        if (dirtyCustomerIds.has(cid)) {
          await recalcCustomerBalance(cid, db);
          continue;
        }
        const cSales = freshSales.filter((s) => s.customer_id === cid && s.status === "completed" && !s.deleted_at);
        const cPays = freshPays.filter((p) => p.customer_id === cid && !p.sale_id && !p.deleted_at);
        const cReturns = freshReturns.filter(
          (r) => r.customer_id === cid && r.refund_method === "debt_reduce" && !r.deleted_at
        );
        const ledgerBal = computeCustomerBalance({
          opening_balance: cust.opening_balance,
          completedSales: cSales,
          debtOnlyPayments: cPays,
          debtReduceReturns: cReturns,
        });
        const nextOffset = roundMoney(roundMoney(cust.balance) - ledgerBal);
        if (Math.abs(safeNumber(cust.external_balance_offset, 0) - nextOffset) > 0.01) {
          await db.put(STORES.customers, { ...cust, external_balance_offset: nextOffset });
        }
      }
    }
  }

  if (productsMerged > 0) {
    notifyChange(STORES.products);
    notifyChange(STORES.overrides);
  }
  if (customersMerged > 0) notifyChange(STORES.customers);
  if (salesMerged > 0) notifyChange(STORES.sales);
  if (paymentsMerged > 0) notifyChange(STORES.payments);
  return { productsMerged, customersMerged, salesMerged, paymentsMerged };
}

export async function countOtherWorkersLocalSales(): Promise<number> {
  const db = await ensureLocalDB();
  const [cfg, salesAll] = await Promise.all([
    readSyncConfigInternal(db),
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
  ]);
  return salesAll.filter(
    (s) =>
      !s.deleted_at &&
      s.created_by === "sync-server" &&
      Boolean(s.worker_id) &&
      s.worker_id !== cfg.workerId &&
      (!cfg.deviceId || s.device_id !== cfg.deviceId)
  ).length;
}

export async function purgeOtherWorkersLocalSales(): Promise<{ salesRemoved: number; paymentsRemoved: number }> {
  const db = await ensureLocalDB();
  const [cfg, salesAll, paymentsAll] = await Promise.all([
    readSyncConfigInternal(db),
    db.getAll(STORES.sales) as Promise<LocalSale[]>,
    db.getAll(STORES.payments) as Promise<LocalPayment[]>,
  ]);
  let salesRemoved = 0;
  let paymentsRemoved = 0;
  for (const s of salesAll) {
    if (
      s.created_by === "sync-server" &&
      Boolean(s.worker_id) &&
      s.worker_id !== cfg.workerId &&
      (!cfg.deviceId || s.device_id !== cfg.deviceId)
    ) {
      await db.delete(STORES.sales, s.id);
      salesRemoved += 1;
    }
  }
  for (const p of paymentsAll) {
    if (
      p.created_by === "sync-server" &&
      Boolean(p.worker_id) &&
      p.worker_id !== cfg.workerId &&
      (!cfg.deviceId || p.device_id !== cfg.deviceId)
    ) {
      await db.delete(STORES.payments, p.id);
      paymentsRemoved += 1;
    }
  }
  if (salesRemoved > 0) notifyChange(STORES.sales);
  if (paymentsRemoved > 0) notifyChange(STORES.payments);
  return { salesRemoved, paymentsRemoved };
}

// ==================== TELEGRAM ORDERS (2-WAY BOT -> POS) ====================

export async function listLocalTelegramOrders(status?: LocalTelegramOrder["status"]): Promise<LocalTelegramOrder[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.telegram_orders)) as LocalTelegramOrder[];
  return all
    .filter((o) => !status || o.status === status)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createLocalTelegramOrder(input: {
  id?: string;
  customer_id: string;
  customer_name: string;
  customer_phone?: string | null;
  telegram_chat_id: number;
  items: LocalTelegramOrderItem[];
  delivery_date?: string | null;
  delivery_slot?: string | null;
  note?: string | null;
}): Promise<LocalTelegramOrder> {
  const db = await ensureLocalDB();
  const now = new Date().toISOString();
  const totalAmount = input.items.reduce((s, it) => s + roundMoney(it.total_price), 0);
  const order: LocalTelegramOrder = {
    id: input.id || newIdempotencyKey(),
    customer_id: input.customer_id,
    customer_name: input.customer_name,
    customer_phone: input.customer_phone ?? null,
    telegram_chat_id: input.telegram_chat_id,
    items: input.items,
    total_amount: roundMoney(totalAmount),
    delivery_date: input.delivery_date ?? null,
    delivery_slot: input.delivery_slot ?? null,
    note: input.note?.trim() || null,
    status: "pending",
    created_at: now,
    updated_at: now,
  };
  await db.put(STORES.telegram_orders, order);
  notifyChange(STORES.telegram_orders);
  return order;
}

export async function updateLocalTelegramOrderStatus(
  id: string,
  status: LocalTelegramOrder["status"],
  cancelReason?: string | null
): Promise<LocalTelegramOrder | null> {
  const db = await ensureLocalDB();
  const existing = (await db.get(STORES.telegram_orders, id)) as LocalTelegramOrder | undefined;
  if (!existing) return null;
  const now = new Date().toISOString();
  const next: LocalTelegramOrder = {
    ...existing,
    status,
    ...(status === "cancelled" ? { cancelled_at: now, cancel_reason: cancelReason ?? "Mijoz bekor qildi" } : {}),
    updated_at: now,
  };
  await db.put(STORES.telegram_orders, next);
  notifyChange(STORES.telegram_orders);
  return next;
}

export async function cancelCustomerTelegramOrder(
  chatId: number,
  orderIdPrefix?: string | null,
  reason = "Mijoz Telegram botdan bekor qildi"
): Promise<LocalTelegramOrder | null> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.telegram_orders)) as LocalTelegramOrder[];
  const candidates = all
    .filter((o) => o.telegram_chat_id === chatId && o.status === "pending")
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const target = orderIdPrefix
    ? candidates.find((o) => o.id === orderIdPrefix || o.id.startsWith(orderIdPrefix))
    : candidates[0];
  if (!target) return null;
  return updateLocalTelegramOrderStatus(target.id, "cancelled", reason);
}

// ==================== WORKER CASH HANDOVERS (INKASSO) ====================

export async function listLocalCashHandovers(): Promise<LocalCashHandover[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.cash_handovers)) as LocalCashHandover[];
  return all.filter((h) => !h.deleted_at).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createLocalCashHandover(input: {
  worker_id: string;
  worker_name: string;
  amount: number;
  handover_type?: "cash" | "click";
  note?: string | null;
  confirmed_by?: string;
}): Promise<LocalCashHandover> {
  const db = await ensureLocalDB();
  const amt = roundMoney(Math.max(0, input.amount));
  if (amt <= 0) throw new Error("Topshiriladigan summa 0 dan katta bo'lishi kerak");
  const entry: LocalCashHandover = {
    id: newIdempotencyKey(),
    worker_id: input.worker_id,
    worker_name: input.worker_name.trim() || "Ishchi",
    amount: amt,
    handover_type: input.handover_type ?? "cash",
    note: input.note?.trim() || null,
    confirmed_by: input.confirmed_by?.trim() || "Boshliq",
    created_at: new Date().toISOString(),
    deleted_at: null,
    idempotency_key: newIdempotencyKey(),
  };
  await db.put(STORES.cash_handovers, entry);
  await logAudit(db, "cash_handovers", entry.id, "INSERT", null, entry as unknown as Record<string, unknown>);
  notifyChange(STORES.cash_handovers);
  return entry;
}

export async function deleteLocalCashHandover(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.cash_handovers, id)) as LocalCashHandover | undefined;
  if (!prev) return;
  await db.put(STORES.cash_handovers, { ...prev, deleted_at: new Date().toISOString() });
  await logAudit(db, "cash_handovers", id, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.cash_handovers);
}

// ==================== EXPENSES (RASXOD: O'ZIM vs ISHXONA) ====================

export async function listLocalExpenses(opts?: {
  fromTs?: number;
  toTs?: number;
  workerId?: string;
  branchId?: string;
  scope?: "company" | "personal" | "all";
}): Promise<LocalExpense[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.expenses)) as LocalExpense[];
  return all
    .filter((e) => {
      if (e.deleted_at) return false;
      const ms = new Date(e.created_at).getTime();
      if (opts?.fromTs !== undefined && ms < opts.fromTs) return false;
      if (opts?.toTs !== undefined && ms > opts.toTs) return false;
      if (opts?.workerId && opts.workerId !== "all" && e.worker_id !== opts.workerId) return false;
      if (opts?.branchId && opts.branchId !== "all" && e.branch_id !== opts.branchId) return false;
      if (opts?.scope && opts.scope !== "all" && e.scope !== opts.scope) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createLocalExpense(input: {
  scope: "company" | "personal";
  category: string;
  amount: number;
  note?: string | null;
  branch_id?: string | null;
  worker_id?: string;
  worker_name?: string;
}): Promise<LocalExpense> {
  const db = await ensureLocalDB();
  const amt = roundMoney(Math.max(0, input.amount));
  if (amt <= 0) throw new Error("Rasxod summasi 0 dan katta bo'lishi kerak");
  const [syncCfg, activeShift] = await Promise.all([readSyncConfigInternal(db), getLocalActiveShift()]);
  const now = new Date().toISOString();
  const entry: LocalExpense = {
    id: newIdempotencyKey(),
    scope: input.scope === "personal" ? "personal" : "company",
    category: input.category.trim() || (input.scope === "personal" ? "Shaxsiy rasxod" : "Ishxona rasxodi"),
    amount: amt,
    note: input.note?.trim() || null,
    worker_id: input.worker_id || syncCfg.workerId || "local-owner",
    worker_name: input.worker_name || syncCfg.workerName || "Muzaffar",
    branch_id: input.branch_id ?? activeShift?.branch_id ?? null,
    shift_id: activeShift?.id ?? null,
    created_at: now,
    deleted_at: null,
    idempotency_key: newIdempotencyKey(),
  };
  await db.put(STORES.expenses, entry);
  if (entry.shift_id) await recalcShiftStats(entry.shift_id, db);
  await logAudit(
    db,
    "expenses",
    entry.id,
    "INSERT",
    null,
    entry as unknown as Record<string, unknown>,
    entry.worker_id,
    entry.worker_name
  );
  notifyChange(STORES.expenses);
  return entry;
}

export async function deleteLocalExpense(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.expenses, id)) as LocalExpense | undefined;
  if (!prev) return;
  await db.put(STORES.expenses, { ...prev, deleted_at: new Date().toISOString() });
  if (prev.shift_id) await recalcShiftStats(prev.shift_id, db);
  await logAudit(db, "expenses", id, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.expenses);
}

// ==================== CUSTOMER RETURNS (VOZVRAT) ====================

export async function listLocalReturns(opts?: {
  fromTs?: number;
  toTs?: number;
  customerId?: string;
  workerId?: string;
  branchId?: string;
}): Promise<LocalReturn[]> {
  const db = await ensureLocalDB();
  const all = (await db.getAll(STORES.returns)) as LocalReturn[];
  return all
    .filter((r) => {
      if (r.deleted_at) return false;
      const ms = new Date(r.created_at).getTime();
      if (opts?.fromTs !== undefined && ms < opts.fromTs) return false;
      if (opts?.toTs !== undefined && ms > opts.toTs) return false;
      if (opts?.customerId && r.customer_id !== opts.customerId) return false;
      if (opts?.workerId && opts.workerId !== "all" && r.worker_id !== opts.workerId) return false;
      if (opts?.branchId && opts.branchId !== "all" && r.branch_id !== opts.branchId) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function createLocalReturn(input: {
  customer_id: string;
  refund_method: "debt_reduce" | "cash_refund";
  items: Array<{ product_id: string; quantity: number; unit_price: number; unit?: string | null }>;
  note?: string | null;
  warehouse_id?: string | null;
  branch_id?: string | null;
}): Promise<LocalReturn> {
  const db = await ensureLocalDB();
  const cust = await getLocalCustomer(input.customer_id);
  if (!cust) throw new Error("Mijoz topilmadi");

  const now = new Date().toISOString();
  const [whs, activeShift, syncCfg] = await Promise.all([
    listLocalWarehouses(),
    getLocalActiveShift(),
    readSyncConfigInternal(db),
  ]);
  const whId = input.warehouse_id || activeShift?.warehouse_id || whs[0]?.id || null;

  const stagedMutations: Array<{
    prod: LocalProduct;
    qty: number;
    baseQty: number;
    item: LocalReturnItem;
  }> = [];
  let totalReturn = 0;

  for (const raw of input.items) {
    const qty = roundQty(raw.quantity);
    if (qty <= 0) continue;
    const prod = (await db.get(STORES.products, raw.product_id)) as LocalProduct | undefined;
    if (!prod || prod.deleted_at) continue;
    const baseUnit = getProductUnit(prod.name, prod.category, prod.unit);
    const resolvedUnit = raw.unit?.trim() || baseUnit;
    const baseQty =
      resolvedUnit === "kg" && baseUnit !== "kg" && safeNumber(prod.kg_factor, 0) > 0
        ? roundQty(qty / safeNumber(prod.kg_factor, 1))
        : qty;
    const unitPrice = Math.max(0, roundMoney(raw.unit_price));
    const totalPrice = Math.round(qty * unitPrice);
    totalReturn += totalPrice;
    stagedMutations.push({
      prod,
      qty,
      baseQty,
      item: {
        product_id: prod.id,
        product_name: prod.name,
        unit: resolvedUnit,
        quantity: qty,
        unit_price: unitPrice,
        total_price: totalPrice,
      },
    });
  }

  if (stagedMutations.length === 0 || totalReturn <= 0) {
    throw new Error("Qaytariladigan kamida 1 ta mahsulot va summani kiriting");
  }

  const createdBatchIds: string[] = [];
  for (const m of stagedMutations) {
    await db.put(STORES.products, {
      ...m.prod,
      stock_qty: roundQty(m.prod.stock_qty + m.baseQty),
      sold_qty: Math.max(0, roundQty((m.prod.sold_qty ?? 0) - m.baseQty)),
      updated_at: now,
    });
    if (whId) {
      const bid = newIdempotencyKey();
      createdBatchIds.push(bid);
      await db.put(STORES.batches, {
        id: bid,
        product_id: m.prod.id,
        warehouse_id: whId,
        quantity: m.baseQty,
        remaining: m.baseQty,
        cost_price: m.prod.cost_price,
        created_at: now,
      } satisfies LocalBatch);
    }
  }

  const ret: LocalReturn = {
    id: newIdempotencyKey(),
    customer_id: cust.id,
    customer_name: cust.name,
    refund_method: input.refund_method === "cash_refund" ? "cash_refund" : "debt_reduce",
    items: stagedMutations.map((m) => m.item),
    total_return: roundMoney(totalReturn),
    note: input.note?.trim() || null,
    worker_id: syncCfg.workerId || "local-owner",
    worker_name: syncCfg.workerName || "Muzaffar",
    warehouse_id: whId,
    branch_id: input.branch_id ?? cust.branch_id ?? activeShift?.branch_id ?? null,
    shift_id: activeShift?.id ?? null,
    batch_ids: createdBatchIds,
    created_at: now,
    deleted_at: null,
    idempotency_key: newIdempotencyKey(),
  };

  await db.put(STORES.returns, ret);
  await recalcCustomerBalance(cust.id, db);
  if (ret.shift_id) await recalcShiftStats(ret.shift_id, db);
  await logAudit(
    db,
    "returns",
    ret.id,
    "INSERT",
    null,
    ret as unknown as Record<string, unknown>,
    ret.worker_id,
    ret.worker_name
  );
  notifyChange(STORES.returns);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
  notifyChange(STORES.customers);
  return ret;
}

export async function deleteLocalReturn(id: string): Promise<void> {
  const db = await ensureLocalDB();
  const prev = (await db.get(STORES.returns, id)) as LocalReturn | undefined;
  if (!prev || prev.deleted_at) return;
  const now = new Date().toISOString();
  for (const it of prev.items) {
    const prod = (await db.get(STORES.products, it.product_id)) as LocalProduct | undefined;
    if (prod) {
      await db.put(STORES.products, {
        ...prod,
        stock_qty: roundQty(prod.stock_qty - it.quantity),
        sold_qty: roundQty((prod.sold_qty ?? 0) + it.quantity),
        updated_at: now,
      });
    }
  }
  for (const bid of prev.batch_ids ?? []) {
    await db.delete(STORES.batches, bid);
  }
  await db.put(STORES.returns, { ...prev, deleted_at: now });
  await recalcCustomerBalance(prev.customer_id, db);
  if (prev.shift_id) await recalcShiftStats(prev.shift_id, db);
  await logAudit(db, "returns", id, "DELETE", prev as unknown as Record<string, unknown>, null);
  notifyChange(STORES.returns);
  notifyChange(STORES.products);
  notifyChange(STORES.batches);
  notifyChange(STORES.customers);
}
