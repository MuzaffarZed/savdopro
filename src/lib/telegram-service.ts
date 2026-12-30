/**
 * SavdoPro POS — Telegram Bot Integratsiyasi & Mijozlarni Xavfsiz Bog'lash Moduli
 * Rasmiy Standart: Xusniddin 2002 / Janob Muzaffar texnik spetsifikatsiyasi
 * Dasturchi: MuzaffarZed
 */

import { supabase } from "@/integrations/supabase/client";
import { fmtMoney, fmtDate, localDateISO } from "./format";
import { dayBoundsMs } from "./accounting";
import {
  cancelCustomerTelegramOrder,
  createLocalTelegramOrder,
  getCustomerLastSale,
  getPOSCatalog,
  getSyncNetworkConfig,
  listCustomerCustomPrices,
  listLocalCustomers,
  listLocalExpenses,
  listLocalPayments,
  listLocalProducts,
  listLocalReturns,
  listLocalSales,
  listLocalTelegramOrders,
  subscribeLocalDB,
  type LocalCustomer,
  type LocalPayment,
  type LocalSale,
  type LocalTelegramOrderItem,
} from "./local-db";
import { analyzeLocalBusinessOffline, answerOfflineAiQuestion, parseUzbekTradeCommand } from "./offline-ai";
import { getNativeBridge, isAndroidNativeApp, notifyNewTelegramOrderNative } from "./native-bridge";
import { getFeatureFlags } from "./feature-settings";

// ======================= MODELLAR VA TURLAR =======================

export type LinkStatus = "not_linked" | "linked" | "disconnected";

export interface CustomerTelegramLink {
  id?: string;
  customerId: string;
  telegramChatId?: number | null;
  telegramUsername?: string | null;
  linkStatus: LinkStatus;
  tokenHash?: string | null;
  tokenExpiresAt?: string | null;
  linkedAt?: string | null;
  updatedAt?: string;
}

export interface TelegramOutboxMessage {
  id: string;
  customerId?: string | null;
  customerName?: string;
  saleId?: string | null;
  paymentId?: string | null;
  eventType: "sale" | "payment" | "history" | "reminder" | "test";
  telegramChatId: number;
  status: "pending" | "processing" | "sent" | "failed";
  telegramMessageId?: number | null;
  formattedText: string;
  attemptCount: number;
  lastError?: string | null;
  idempotencyKey: string;
  createdAt: string;
  sentAt?: string | null;
  nextRetryAt?: string | null;
}

export interface TelegramBotSettings {
  botToken: string;
  botUsername: string;
  businessName: string;
  autoSendSale: boolean;
  autoSendPayment: boolean;
  cloudWebhookEnabled?: boolean;
  cloudWebhookSecret?: string;
  bossChatIds?: string;
  bossAutoEveningReport?: boolean;
  bossEveningHour?: number;
  bossAnomalyAlerts?: boolean;
}

export interface SaleReceiptPayload {
  saleNumber: string;
  date: Date;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    unit?: string;
    lineTotal: number;
  }>;
  saleTotal: number;
  salePaid: number;
  saleDebt: number;
  previousBalance: number;
  newDebt: number;
  currentBalance: number;
  paymentMethod: string;
  splitCash?: number;
  splitClick?: number;
  discountAmount?: number;
  cashierName?: string;
  branchName?: string;
  note?: string;
}

export interface PaymentReceiptPayload {
  paymentNumber: string;
  date: Date;
  paymentMethod: string;
  paymentAmount: number;
  previousBalance: number;
  currentBalance: number;
}

// ======================= DOIMIY SOZLAMALAR VA LOCAL STORE =======================

const TG_SETTINGS_STORAGE_KEY = "savdopro_telegram_settings_v2";
const TG_LINKS_STORAGE_KEY = "savdopro_customer_telegram_links_v2";
const TG_MESSAGES_STORAGE_KEY = "savdopro_telegram_messages_outbox_v2";
const TG_LAST_UPDATE_ID_KEY = "savdopro_telegram_last_update_id_v2";
const TG_POLL_HEALTH_KEY = "savdopro_telegram_poll_health_v1";

export interface TelegramPollHealth {
  lastPollAt?: string | null;
  lastOkAt?: string | null;
  lastReplyAt?: string | null;
  lastError?: string | null;
  lastProcessedCount?: number;
}

export function getTelegramPollHealth(): TelegramPollHealth {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(TG_POLL_HEALTH_KEY);
    return raw ? (JSON.parse(raw) as TelegramPollHealth) : {};
  } catch {
    return {};
  }
}

function updateTelegramPollHealth(patch: Partial<TelegramPollHealth>): void {
  if (typeof window === "undefined") return;
  try {
    const next = { ...getTelegramPollHealth(), ...patch };
    localStorage.setItem(TG_POLL_HEALTH_KEY, JSON.stringify(next));
  } catch {}
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const DEFAULT_TELEGRAM_SETTINGS: TelegramBotSettings = {
  botToken: "",
  botUsername: "SavdoProBot",
  businessName: "SavdoPro",
  autoSendSale: true,
  autoSendPayment: true,
};

export function loadTelegramSettings(): TelegramBotSettings {
  if (typeof window === "undefined") return DEFAULT_TELEGRAM_SETTINGS;
  try {
    const raw = localStorage.getItem(TG_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_TELEGRAM_SETTINGS;
    return { ...DEFAULT_TELEGRAM_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_TELEGRAM_SETTINGS;
  }
}

export function saveTelegramSettings(settings: Partial<TelegramBotSettings>): TelegramBotSettings {
  const current = loadTelegramSettings();
  const updated = { ...current, ...settings };
  if (typeof window !== "undefined") {
    localStorage.setItem(TG_SETTINGS_STORAGE_KEY, JSON.stringify(updated));
    setTimeout(() => void syncTelegramBotCacheToNative(), 50);
  }
  return updated;
}

// Local cache for links
export function loadLocalLinks(): Record<string, CustomerTelegramLink> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(TG_LINKS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getLocalCustomerTelegramLink(customerId: string): CustomerTelegramLink | null {
  const local = loadLocalLinks();
  return local[customerId] ?? null;
}

export function getAllLocalCustomerTelegramLinks(): Record<string, CustomerTelegramLink> {
  return loadLocalLinks();
}

export function saveLocalLinks(links: Record<string, CustomerTelegramLink>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(TG_LINKS_STORAGE_KEY, JSON.stringify(links));
    setTimeout(() => void syncTelegramBotCacheToNative(), 50);
  } catch {}
}

// Local cache for messages outbox
export function loadLocalOutbox(): TelegramOutboxMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(TG_MESSAGES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalOutbox(messages: TelegramOutboxMessage[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(TG_MESSAGES_STORAGE_KEY, JSON.stringify(messages.slice(0, 500)));
  } catch {}
}

function getLastUpdateId(): number {
  if (typeof window === "undefined") return 0;
  let localId = 0;
  try {
    const v = localStorage.getItem(TG_LAST_UPDATE_ID_KEY);
    localId = v ? parseInt(v, 10) || 0 : 0;
  } catch {}
  try {
    const nativeId = Number(getNativeBridge()?.getTelegramLastUpdateId?.() || 0);
    if (nativeId > localId) {
      localStorage.setItem(TG_LAST_UPDATE_ID_KEY, String(nativeId));
      return nativeId;
    }
  } catch {}
  return localId;
}

function setLastUpdateId(id: number): void {
  if (typeof window === "undefined") return;
  try {
    const current = getLastUpdateId();
    const next = Math.max(current, id);
    localStorage.setItem(TG_LAST_UPDATE_ID_KEY, String(next));
    getNativeBridge()?.setTelegramLastUpdateId?.(next);
  } catch {}
}

// ======================= SHA-256 VA TOKEN XAVFSIZLIGI =======================

export async function computeSha256(str: string): Promise<string> {
  if (typeof window !== "undefined" && window.crypto && window.crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(str);
    const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Pure-JS FIPS 180-4 SHA-256 fallback for HTTP LAN sessions without crypto.subtle
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const bytes = new TextEncoder().encode(str);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H).map((x) => x.toString(16).padStart(8, "0")).join("");
}

export function generateRandomToken(): string {
  if (typeof window !== "undefined" && window.crypto) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

// ======================= MIJOZNI TELEGRAMGA BOG'LASH =======================

export interface GeneratedDeepLinkResult {
  deepLink: string;
  rawToken: string;
  qrDataUrl: string;
  expiresAt: string;
}

/**
 * Mijoz uchun xavfsiz, bir martalik va muddati 24 soat bo'lgan ulanish havolasi va QR-kod yaratadi.
 */
export async function createCustomerDeepLink(
  customerId: string,
  botUsernameOverride?: string
): Promise<GeneratedDeepLinkResult> {
  const settings = loadTelegramSettings();
  const rawBotUser = (botUsernameOverride || settings.botUsername || "SavdoProBot").replace("@", "").trim();
  const rawToken = generateRandomToken();
  const tokenHash = await computeSha256(rawToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  // Local saqlash
  const local = loadLocalLinks();
  const existing = local[customerId];
  local[customerId] = {
    customerId,
    telegramChatId: existing?.telegramChatId ?? null,
    telegramUsername: existing?.telegramUsername ?? null,
    linkStatus: existing?.linkStatus === "linked" ? "linked" : "not_linked",
    tokenHash,
    tokenExpiresAt: expiresAt,
    linkedAt: existing?.linkedAt ?? null,
    updatedAt: new Date().toISOString(),
  };
  saveLocalLinks(local);

  // Supabase saqlashni fonda bajaramiz (UI ni bloklamasligi uchun)
  void Promise.resolve(
    supabase.from("customer_telegram_links" as never).upsert({
      customer_id: customerId,
      token_hash: tokenHash,
      token_expires_at: expiresAt,
      link_status: existing?.linkStatus === "linked" ? "linked" : "not_linked",
      updated_at: new Date().toISOString(),
    } as never)
  ).catch(() => {});

  // 24/7 Cloud Bot uchun pending tokenni ham sp_tg_save_pending_token orqali yozib qo'yamiz
  void (async () => {
    try {
      const cfg = await getSyncNetworkConfig();
      const custs = await listLocalCustomers();
      const cust = custs.find((c) => c.id === customerId);
      await supabase.rpc("sp_tg_save_pending_token" as never, {
        p_network_code: cfg.networkCode || "savdopro-2026",
        p_customer_id: customerId,
        p_customer_name: cust?.name || null,
        p_token_hash: tokenHash,
        p_expires_at: expiresAt,
      } as never);
    } catch {}
  })();

  const deepLink = `https://t.me/${rawBotUser}?start=link_${rawToken}`;
  const { default: QRCode } = await import("qrcode");
  const qrDataUrl = await QRCode.toDataURL(deepLink, {
    width: 280,
    margin: 1.5,
    color: {
      dark: "#0284c7",
      light: "#ffffff",
    },
  });

  return {
    deepLink,
    rawToken,
    qrDataUrl,
    expiresAt,
  };
}

/**
 * Mijozning joriy Telegram bog'lanish statusini tekshirish
 */
export async function getCustomerTelegramLink(customerId: string): Promise<CustomerTelegramLink> {
  const local = loadLocalLinks();
  const localData = local[customerId];

  // Lokal bazada allaqachon ulangan bo'lsa yoki oflayn bo'lsa — 0ms darhol qaytaramiz
  if (localData && localData.linkStatus === "linked" && localData.telegramChatId) {
    return localData;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine && localData) {
    return localData;
  }

  try {
    const queryPromise = supabase
      .from("customer_telegram_links" as never)
      .select("*")
      .eq("customer_id", customerId)
      .maybeSingle();
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500));
    const result = await Promise.race([queryPromise, timeoutPromise]);

    if (result && !result.error && result.data) {
      const row = result.data as {
        customer_id: string;
        telegram_chat_id: number | null;
        telegram_username: string | null;
        link_status: LinkStatus;
        token_hash: string | null;
        token_expires_at: string | null;
        linked_at: string | null;
      };
      const merged: CustomerTelegramLink = {
        customerId: row.customer_id,
        telegramChatId: row.telegram_chat_id,
        telegramUsername: row.telegram_username,
        linkStatus: row.link_status || "not_linked",
        tokenHash: row.token_hash,
        tokenExpiresAt: row.token_expires_at,
        linkedAt: row.linked_at,
      };
      local[customerId] = merged;
      saveLocalLinks(local);
      return merged;
    }
  } catch {
    // fallback to local
  }

  if (localData) return localData;

  return {
    customerId,
    linkStatus: "not_linked",
  };
}

/**
 * Mijozning Telegram bog'lanishini uzish (Disconnect)
 */
export async function disconnectCustomerTelegram(customerId: string): Promise<boolean> {
  const local = loadLocalLinks();
  if (local[customerId]) {
    local[customerId].linkStatus = "disconnected";
    local[customerId].telegramChatId = null;
    local[customerId].tokenHash = null;
    local[customerId].updatedAt = new Date().toISOString();
    saveLocalLinks(local);
  }

  try {
    await supabase.from("customer_telegram_links" as never).upsert({
      customer_id: customerId,
      link_status: "disconnected",
      telegram_chat_id: null,
      token_hash: null,
      updated_at: new Date().toISOString(),
    } as never);
  } catch {
    // fallback
  }

  return true;
}

/**
 * Chat ID bo'yicha bog'langan mijoz ID sini topish
 */
export function getCustomerByTelegramChatId(chatId: number): CustomerTelegramLink | null {
  const local = loadLocalLinks();
  const targetId = Number(chatId);
  for (const link of Object.values(local)) {
    if (Number(link.telegramChatId) === targetId && link.linkStatus === "linked") {
      return link;
    }
  }
  return null;
}

async function resolveCustomerByTelegramChatId(chatId: number): Promise<CustomerTelegramLink | null> {
  const localMatch = getCustomerByTelegramChatId(chatId);
  if (localMatch) return localMatch;

  try {
    const queryPromise = supabase
      .from("customer_telegram_links" as never)
      .select("*")
      .eq("telegram_chat_id", Number(chatId))
      .eq("link_status", "linked")
      .maybeSingle();
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500));
    const result = await Promise.race([queryPromise, timeoutPromise]);
    if (result && !result.error && result.data) {
      const row = result.data as {
        customer_id: string;
        telegram_chat_id: number | null;
        telegram_username: string | null;
        link_status: LinkStatus;
        linked_at: string | null;
      };
      const merged: CustomerTelegramLink = {
        customerId: row.customer_id,
        telegramChatId: row.telegram_chat_id,
        telegramUsername: row.telegram_username,
        linkStatus: row.link_status || "linked",
        linkedAt: row.linked_at,
      };
      const local = loadLocalLinks();
      local[row.customer_id] = merged;
      saveLocalLinks(local);
      return merged;
    }
  } catch {}
  return null;
}

/**
 * Bot tomondan tokenni tekshirish va Chat ID ni bog'lash
 */
export async function verifyAndBindCustomerTelegram(
  rawToken: string,
  chatId: number,
  username?: string,
  opts?: { forceRelink?: boolean }
): Promise<{
  ok: boolean;
  customerId?: string;
  customerName?: string;
  alreadyLinkedTo?: { customerId: string; name: string; phone?: string | null; username?: string | null };
  targetCustomer?: { customerId: string; name: string; phone?: string | null };
  error?: string;
}> {
  const tokenHash = await computeSha256(rawToken);
  const now = new Date();
  const local = loadLocalLinks();

  // 1. Token mosligini avval topamiz (shunda eski va yangi mijoz ismini aniq ko'rsata olamiz)
  let targetCustomerId: string | null = null;
  for (const [cid, link] of Object.entries(local)) {
    if (link.tokenHash === tokenHash) {
      if (link.tokenExpiresAt && new Date(link.tokenExpiresAt) < now) {
        return { ok: false, error: "Ulanish havolasi muddati o'tgan (24 soat tugagan)." };
      }
      targetCustomerId = cid;
      break;
    }
  }

  if (!targetCustomerId) {
    return { ok: false, error: "Ulanish kodi topilmadi yoki allaqachon ishlatilgan." };
  }

  let localCustomers: LocalCustomer[] = [];
  try {
    localCustomers = await listLocalCustomers();
  } catch {}
  const targetCustObj = localCustomers.find((c) => c.id === targetCustomerId);

  // 2. Shu Telegram chatId boshqa mijozga bog'langan bo'lsa tekshirish
  const conflictingEntries = Object.entries(local).filter(
    ([cid, link]) =>
      cid !== targetCustomerId &&
      link.telegramChatId === chatId &&
      link.linkStatus === "linked"
  );

  if (conflictingEntries.length > 0 && !opts?.forceRelink) {
    const [prevCid, prevLink] = conflictingEntries[0];
    const prevCustObj = localCustomers.find((c) => c.id === prevCid);
    const prevName = prevCustObj?.name || `Mijoz #${prevCid.slice(0, 6)}`;
    return {
      ok: false,
      alreadyLinkedTo: {
        customerId: prevCid,
        name: prevName,
        phone: prevCustObj?.phone ?? null,
        username: prevLink.telegramUsername ?? null,
      },
      targetCustomer: {
        customerId: targetCustomerId,
        name: targetCustObj?.name || "Yangi mijoz",
        phone: targetCustObj?.phone ?? null,
      },
      error: `Ushbu Telegram hisobi avval "${prevName}" profiliga bog'langan.`,
    };
  }

  // 3. Agar "Almashtirish (relink)" tanlangan bo'lsa — eski bog'lanishni xavfsiz uzamiz
  if (conflictingEntries.length > 0 && opts?.forceRelink) {
    for (const [prevCid, prevLink] of conflictingEntries) {
      local[prevCid] = {
        ...prevLink,
        telegramChatId: null,
        telegramUsername: null,
        linkStatus: "disconnected",
        updatedAt: now.toISOString(),
      };
      try {
        await supabase
          .from("customer_telegram_links" as never)
          .update({
            telegram_chat_id: null,
            telegram_username: null,
            link_status: "disconnected",
            updated_at: now.toISOString(),
          } as never)
          .eq("customer_id", prevCid);
      } catch {}
    }
  }

  // 4. Bog'lashni yakunlash (Tokenni bir martalik qilib bekor qilish)
  local[targetCustomerId] = {
    ...local[targetCustomerId],
    telegramChatId: chatId,
    telegramUsername: username || null,
    linkStatus: "linked",
    linkedAt: now.toISOString(),
    tokenHash: null,
    tokenExpiresAt: null,
    updatedAt: now.toISOString(),
  };
  saveLocalLinks(local);

  try {
    await supabase.from("customer_telegram_links" as never).upsert({
      customer_id: targetCustomerId,
      telegram_chat_id: chatId,
      telegram_username: username || null,
      link_status: "linked",
      linked_at: now.toISOString(),
      token_hash: null,
      token_expires_at: null,
      updated_at: now.toISOString(),
    } as never);
  } catch {}

  // SavdoPro tizimida ochiq oynalarga darhol xabar tarqatish (Zero-Lag UI update)
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("savdopro_telegram_link_success", {
        detail: { customerId: targetCustomerId, chatId, username },
      })
    );
  }

  return {
    ok: true,
    customerId: targetCustomerId,
    customerName: targetCustObj?.name || undefined,
  };
}

// ======================= EXACT SHABLON FORMATTERLAR (UZBEK UZS) =======================

export function escapeTelegramHtml(text: string): string {
  if (!text) return "";
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export const CUSTOMER_BOT_KEYBOARD = {
  keyboard: [
    [{ text: "📊 Balans va Qarz" }, { text: "📜 To'liq tarix" }],
    [{ text: "🧾 Xaridlar tarixi" }, { text: "💰 To'lovlar tarixi" }],
    [{ text: "🛒 Buyurtma berish" }, { text: "📋 Mening buyurtmalarim" }],
  ],
  resize_keyboard: true,
  persistent: true,
};

export function getCustomerBotKeyboard() {
  if (getFeatureFlags().telegramCustomerOrdering) return CUSTOMER_BOT_KEYBOARD;
  return {
    keyboard: [
      [{ text: "📊 Balans va Qarz" }, { text: "📜 To'liq tarix" }],
      [{ text: "🧾 Xaridlar tarixi" }, { text: "💰 To'lovlar tarixi" }],
    ],
    resize_keyboard: true,
    persistent: true,
  };
}

// ======================= 2-WAY TELEGRAM ORDER DRAFT + BOSS REPORT ENGINE =======================

const TG_ORDER_DRAFTS_KEY = "savdopro_tg_order_drafts_v1";
const TG_BOSS_DAILY_SENT_KEY = "savdopro_boss_daily_report_sent_v1";

interface TgOrderDraft {
  awaitingProductId?: string | null;
  awaitingCustomDate?: boolean;
  deliveryDate?: string | null;
  deliverySlot?: string | null;
  items: LocalTelegramOrderItem[];
  updatedAt: number;
}

function loadOrderDrafts(): Record<string, TgOrderDraft> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(TG_ORDER_DRAFTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, TgOrderDraft>) : {};
  } catch {
    return {};
  }
}

function saveOrderDrafts(drafts: Record<string, TgOrderDraft>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(TG_ORDER_DRAFTS_KEY, JSON.stringify(drafts));
  } catch {}
}

export function parseBossChatIds(raw?: string): number[] {
  return String(raw || "")
    .split(/[\s,;]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n !== 0);
}

export async function buildBossDailySummaryText(dateIso = localDateISO()): Promise<string> {
  const settings = loadTelegramSettings();
  const businessName = settings.businessName || "SavdoPro";
  const [fromMs, toMs] = dayBoundsMs(dateIso);
  const [sales, payments, customers, products] = await Promise.all([
    listLocalSales({ fromTs: fromMs, toTs: toMs, includeRolledBack: false }),
    listLocalPayments({ fromTs: fromMs, toTs: toMs }),
    listLocalCustomers(),
    listLocalProducts(),
  ]);

  let totalRev = 0;
  let totalCash = 0;
  let totalClick = 0;
  let totalDebt = 0;
  let totalProfit = 0;
  const workerMap = new Map<string, { name: string; count: number; total: number; cash: number; debt: number }>();

  for (const s of sales) {
    totalRev += Number(s.total_sale || 0);
    totalCash += Number(s.cash_paid || 0);
    totalClick += Number(s.click_paid || 0);
    totalDebt += Number(s.remaining_debt || 0);
    totalProfit += Number(s.profit || 0);
    const wKey = s.worker_id || s.cashier_name || "Asosiy";
    const wName = s.cashier_name || "Asosiy";
    const cur = workerMap.get(wKey) ?? { name: wName, count: 0, total: 0, cash: 0, debt: 0 };
    cur.count += 1;
    cur.total += Number(s.total_sale || 0);
    cur.cash += Number(s.cash_paid || 0);
    cur.debt += Number(s.remaining_debt || 0);
    workerMap.set(wKey, cur);
  }

  const debtRecovered = payments
    .filter((p) => !p.sale_id)
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const totalOutstandingDebt = customers
    .filter((c) => Number(c.balance || 0) > 0)
    .reduce((sum, c) => sum + Number(c.balance || 0), 0);
  const lowStock = products.filter((p) => p.stock_qty > 0 && p.stock_qty <= 5).slice(0, 5);
  const overduePromises = customers.filter(
    (c) => Number(c.balance || 0) > 0 && c.debt_promise_date && c.debt_promise_date <= dateIso
  );

  const lines: string[] = [
    `👑 ${businessName} — BOSHLIQ KUNLIK HISOBOTI (${dateIso})`,
    `━━━━━━━━━━━━━━━━━━━`,
    `🛍️ Savdolar soni: ${sales.length} ta`,
    `💰 Umumiy savdo: ${fmtMoney(totalRev)}`,
    `💵 Naqd kassa: ${fmtMoney(totalCash)}`,
    `💳 Click / Karta: ${fmtMoney(totalClick)}`,
    `📌 Bugungi yangi qarz: ${fmtMoney(totalDebt)}`,
    `♻️ Eski qarzdan undirildi: ${fmtMoney(debtRecovered)}`,
    `📈 Taxminiy foyda: ${fmtMoney(totalProfit)}`,
    `━━━━━━━━━━━━━━━━━━━`,
    `🏦 Jami do'kon qarzlari qoldig'i: ${fmtMoney(totalOutstandingDebt)}`,
  ];

  if (workerMap.size > 0) {
    lines.push(``, `👥 XODIMLAR KESIMI:`);
    for (const w of workerMap.values()) {
      lines.push(`• ${w.name}: ${w.count} chek · ${fmtMoney(w.total)} (Naqd: ${fmtMoney(w.cash)}, Qarz: ${fmtMoney(w.debt)})`);
    }
  }

  if (overduePromises.length > 0) {
    lines.push(``, `⏰ VA'DA MUDDATI KELGAN QARZDORLAR (${overduePromises.length} ta):`);
    for (const c of overduePromises.slice(0, 6)) {
      lines.push(`• ${c.name}: ${fmtMoney(c.balance)} (va'da: ${c.debt_promise_date})`);
    }
  }

  if (lowStock.length > 0) {
    lines.push(``, `📦 QOLDIQ OZ QOLGAN TOVARLAR:`);
    for (const p of lowStock) {
      lines.push(`• ${p.name}: ${p.stock_qty} ${p.unit || "dona"}`);
    }
  }

  lines.push(``, `Dasturchi: MuzaffarZed`);
  return lines.join("\n");
}

export async function sendBossTelegramSummary(
  overrideChatId?: number,
  dateIso?: string
): Promise<{ ok: boolean; sentTo: number; error?: string }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) return { ok: false, sentTo: 0, error: "Bot tokeni kiritilmagan" };
  const targets = overrideChatId ? [overrideChatId] : parseBossChatIds(settings.bossChatIds);
  if (targets.length === 0) {
    return { ok: false, sentTo: 0, error: "Boshliq Chat ID si kiritilmagan" };
  }
  const text = await buildBossDailySummaryText(dateIso);
  let sentTo = 0;
  let lastError: string | undefined;
  for (const cid of targets) {
    const res = await sendChunkedTelegramMessage(settings.botToken, cid, text);
    if (res.ok) sentTo += 1;
    else lastError = res.error;
  }
  return { ok: sentTo > 0, sentTo, error: lastError };
}

export function notifyBossTelegramEvent(title: string, details: string[]): void {
  if (typeof window === "undefined") return;
  if (!getFeatureFlags().bossTelegramReports) return;
  const settings = loadTelegramSettings();
  if (!settings.botToken || settings.bossAnomalyAlerts === false) return;
  const targets = parseBossChatIds(settings.bossChatIds);
  if (targets.length === 0) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  const text = [
    `🚨 ${settings.businessName || "SavdoPro"} — MUHIM SIGNAL`,
    `📌 ${title}`,
    ...details,
    `🕒 ${fmtDate(new Date())}`,
  ].join("\n");

  for (const cid of targets) {
    void sendTelegramDirectMessage(settings.botToken, cid, text).catch(() => {});
  }
}

function dataUrlToJpegBlob(dataUrl: string): Blob | null {
  try {
    const trimmed = (dataUrl || "").trim();
    if (!trimmed.startsWith("data:image/")) return null;
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx <= 0) return null;
    const header = trimmed.slice(5, commaIdx);
    const mime = header.split(";")[0] || "image/jpeg";
    const binStr = atob(trimmed.slice(commaIdx + 1));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

async function sendTelegramProductPhoto(
  botToken: string,
  chatId: number,
  dataUrl: string,
  caption: string,
  replyMarkup?: Record<string, unknown>
): Promise<boolean> {
  const blob = dataUrlToJpegBlob(dataUrl);
  if (!blob) return false;
  try {
    const fd = new FormData();
    fd.append("chat_id", String(chatId));
    fd.append("caption", caption.slice(0, 1020));
    fd.append("photo", blob, "product.jpg");
    if (replyMarkup) {
      fd.append("reply_markup", JSON.stringify(replyMarkup));
    }
    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken.trim()}/sendPhoto`,
      { method: "POST", body: fd },
      10000
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendTelegramDocumentBlob(
  botToken: string,
  chatId: number,
  blob: Blob,
  fileName: string,
  caption?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const fd = new FormData();
    fd.append("chat_id", String(chatId));
    fd.append("document", blob, fileName);
    if (caption) fd.append("caption", caption.slice(0, 1020));
    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken.trim()}/sendDocument`,
      { method: "POST", body: fd },
      15000
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: txt || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Telegramga fayl yuborilmadi" };
  }
}

async function sendTelegramPhotoAlbum(
  botToken: string,
  chatId: number,
  photoItems: Array<{ num: number; name: string; price: number; image_url: string }>
): Promise<void> {
  if (photoItems.length === 0) return;
  if (photoItems.length === 1) {
    const one = photoItems[0];
    await sendTelegramProductPhoto(
      botToken,
      chatId,
      one.image_url,
      `${one.num}. ${one.name} — ${fmtMoney(one.price)}`
    );
    return;
  }
  try {
    const fd = new FormData();
    fd.append("chat_id", String(chatId));
    const mediaArr: Array<{ type: string; media: string; caption: string }> = [];
    let attached = 0;
    for (const item of photoItems.slice(0, 10)) {
      const blob = dataUrlToJpegBlob(item.image_url);
      if (!blob) continue;
      const field = `photo${attached}`;
      fd.append(field, blob, `${field}.jpg`);
      mediaArr.push({
        type: "photo",
        media: `attach://${field}`,
        caption: `${item.num}. ${item.name} — ${fmtMoney(item.price)}`,
      });
      attached += 1;
    }
    if (attached === 0) return;
    if (attached === 1) {
      const one = photoItems.find((x) => dataUrlToJpegBlob(x.image_url));
      if (one) {
        await sendTelegramProductPhoto(botToken, chatId, one.image_url, `${one.num}. ${one.name} — ${fmtMoney(one.price)}`);
      }
      return;
    }
    fd.append("media", JSON.stringify(mediaArr));
    await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken.trim()}/sendMediaGroup`,
      { method: "POST", body: fd },
      12000
    );
  } catch {
    // Fallback gracefully to text catalog below
  }
}

async function sendTelegramOrderCatalog(botToken: string, chatId: number, page: number = 0): Promise<void> {
  const catalog = (await getPOSCatalog()).slice(0, 30);
  if (catalog.length === 0) {
    await sendTelegramDirectMessage(botToken, chatId, "Hozircha buyurtma uchun mahsulotlar ro'yxati bo'sh.", {
      replyMarkup: getCustomerBotKeyboard(),
    });
    return;
  }
  const PAGE_SIZE = 6;
  const totalPages = Math.max(1, Math.ceil(catalog.length / PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const startIdx = safePage * PAGE_SIZE;
  const pageItems = catalog.slice(startIdx, startIdx + PAGE_SIZE);

  // 1) Rasmi bor mahsulotlarni vizual albom qilib yuboramiz (rasmiga qarab tanlash uchun!)
  const photoEntries = pageItems
    .map((p, idx) => ({
      num: startIdx + idx + 1,
      name: p.name,
      price: p.sell_price,
      image_url: p.image_url || "",
    }))
    .filter((x) => x.image_url.startsWith("data:image/"));

  if (photoEntries.length > 0) {
    await sendTelegramPhotoAlbum(botToken, chatId, photoEntries);
  }

  // 2) Pastidan raqamlangan tanlash tugmalarini chiqaramiz
  const inlineRows: Array<Array<{ text: string; callback_data: string }>> = [];
  if (safePage === 0) {
    inlineRows.push([{ text: "🔁 Oxirgi zakazni 1 bosishda takrorlash", callback_data: "ord_repeat" }]);
  }
  for (let i = 0; i < pageItems.length; i += 2) {
    const row: Array<{ text: string; callback_data: string }> = [];
    for (let j = i; j < Math.min(i + 2, pageItems.length); j++) {
      const p = pageItems[j];
      const num = startIdx + j + 1;
      row.push({
        text: `${num}. ${p.name.slice(0, 15)} (${fmtMoney(p.sell_price).replace(" so'm", "")})`,
        callback_data: `ord_p:${p.product_id.slice(0, 36)}`,
      });
    }
    inlineRows.push(row);
  }

  if (totalPages > 1) {
    const navRow: Array<{ text: string; callback_data: string }> = [];
    if (safePage > 0) {
      navRow.push({ text: "⬅️ Oldingi", callback_data: `ord_page:${safePage - 1}` });
    }
    if (safePage < totalPages - 1) {
      navRow.push({ text: `Keyingi ➡️`, callback_data: `ord_page:${safePage + 1}` });
    }
    if (navRow.length > 0) inlineRows.push(navRow);
  }

  const drafts = loadOrderDrafts();
  const draft = drafts[String(chatId)];
  if (draft && draft.items.length > 0) {
    inlineRows.push([
      { text: `📅 Kun/Vaqt tanlab yuborish (${draft.items.length} xil)`, callback_data: "ord_ok" },
    ]);
    inlineRows.push([
      { text: "⚡ Hoziroq yuborish", callback_data: "ord_now" },
      { text: "🗑 Tozalash", callback_data: "ord_clr" },
    ]);
  }
  const listLines = pageItems.map((p, idx) => {
    const num = startIdx + idx + 1;
    const icon = p.image_url ? "🖼" : "📦";
    return `${num}. ${icon} ${p.name} — ${fmtMoney(p.sell_price)}`;
  });
  await sendTelegramDirectMessage(
    botToken,
    chatId,
    `🛒 VITRINA (${safePage + 1}/${totalPages}-sahifa)\nRasmiga qarab raqamli tugmani bosing 👇\n\n${listLines.join("\n")}`,
    { replyMarkup: { inline_keyboard: inlineRows } }
  );
}

async function addProductToTelegramDraft(
  botToken: string,
  chatId: number,
  productId: string,
  qty: number,
  explicitUnit?: string | null
): Promise<void> {
  if (!(qty > 0)) return;
  const catalog = await getPOSCatalog();
  const prod = catalog.find((p) => p.product_id === productId || p.product_id.startsWith(productId));
  if (!prod) {
    await sendTelegramDirectMessage(botToken, chatId, "Mahsulot topilmadi. Qaytadan tanlang.");
    return;
  }
  const drafts = loadOrderDrafts();
  const key = String(chatId);
  const draft: TgOrderDraft = drafts[key] ?? { items: [], updatedAt: Date.now() };
  const unit = explicitUnit?.trim() || prod.unit || "dona";
  const unitPrice = unit === "kg" && prod.kg_sell_price && prod.kg_sell_price > 0 ? prod.kg_sell_price : prod.sell_price;
  const idx = draft.items.findIndex((i) => i.product_id === prod.product_id && (i.unit || "dona") === unit);
  if (idx >= 0) {
    const nextQty = Math.round((draft.items[idx].quantity + qty) * 1000) / 1000;
    draft.items[idx] = {
      ...draft.items[idx],
      quantity: nextQty,
      total_price: Math.round(nextQty * unitPrice),
    };
  } else {
    draft.items.push({
      product_id: prod.product_id,
      product_name: prod.name,
      unit,
      quantity: Math.round(qty * 1000) / 1000,
      sell_price: unitPrice,
      total_price: Math.round(qty * unitPrice),
    });
  }
  draft.awaitingProductId = null;
  draft.awaitingCustomDate = false;
  draft.updatedAt = Date.now();
  drafts[key] = draft;
  saveOrderDrafts(drafts);

  await sendDraftCartSummary(botToken, chatId, draft);
}

async function sendDraftCartSummary(botToken: string, chatId: number, draft: TgOrderDraft): Promise<void> {
  const totalSum = draft.items.reduce((s, it) => s + it.total_price, 0);
  const lines = [
    `🛒 BUYURTMA SAVATI (${draft.items.length} xil):`,
    ...draft.items.map((it, n) => `${n + 1}. ${it.product_name}: ${it.quantity} ${it.unit} = ${fmtMoney(it.total_price)}`),
    `━━━━━━━━━━━━━━━━━━━`,
    `Jami taxminiy: ${fmtMoney(totalSum)}`,
  ];
  await sendTelegramDirectMessage(botToken, chatId, lines.join("\n"), {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: "➕ Yana tovar", callback_data: "ord_more" },
          { text: "📅 Kun/Vaqt tanlab yuborish", callback_data: "ord_ok" },
        ],
        [
          { text: "⚡ Hoziroq yuborish (Bugun)", callback_data: "ord_now" },
          { text: "🗑 Tozalash", callback_data: "ord_clr" },
        ],
      ],
    },
  });
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDateISO(d);
}

function parseDeliveryDateInput(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (clean === "bugun") return addDaysIso(0);
  if (clean === "ertaga") return addDaysIso(1);
  if (clean === "indinga") return addDaysIso(2);
  const plusMatch = clean.match(/^\+?(\d{1,2})\s*(?:kun)?$/);
  if (plusMatch) {
    const n = Number(plusMatch[1]);
    if (n >= 0 && n <= 60) return addDaysIso(n);
  }
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }
  const dmMatch = clean.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/);
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const month = Number(dmMatch[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const now = new Date();
      let yr = dmMatch[3] ? Number(dmMatch[3].length === 2 ? `20${dmMatch[3]}` : dmMatch[3]) : now.getFullYear();
      const cand = new Date(yr, month - 1, day);
      if (!dmMatch[3] && cand.getTime() < now.getTime() - 86_400_000 * 30) {
        yr += 1;
      }
      return `${yr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return null;
}

const SLOT_LABELS: Record<string, string> = {
  m: "Ertalab (08:00-12:00)",
  d: "Tushdan keyin (12:00-17:00)",
  e: "Kechqurun (17:00-21:00)",
  a: "Istalgan vaqt",
};

async function sendDeliveryDayPrompt(botToken: string, chatId: number): Promise<void> {
  const d0 = addDaysIso(0);
  const d1 = addDaysIso(1);
  const d2 = addDaysIso(2);
  await sendTelegramDirectMessage(
    botToken,
    chatId,
    `📅 Qaysi kunga yetkazib beraylik?\nPastdan kunni tanlang 👇`,
    {
      replyMarkup: {
        inline_keyboard: [
          [
            { text: `📅 Bugun (${d0.slice(5)})`, callback_data: `ord_day:${d0}` },
            { text: `📅 Ertaga (${d1.slice(5)})`, callback_data: `ord_day:${d1}` },
          ],
          [
            { text: `📅 Indinga (${d2.slice(5)})`, callback_data: `ord_day:${d2}` },
            { text: "🗓 Boshqa kun yozish", callback_data: "ord_day:custom" },
          ],
          [{ text: "⚡ Hoziroq (Bugun · Istalgan vaqt)", callback_data: "ord_now" }],
        ],
      },
    }
  );
}

async function sendDeliverySlotPrompt(botToken: string, chatId: number, dayIso: string): Promise<void> {
  const dayLabel = dayIso === addDaysIso(0) ? `Bugun (${dayIso})` : dayIso === addDaysIso(1) ? `Ertaga (${dayIso})` : dayIso;
  await sendTelegramDirectMessage(
    botToken,
    chatId,
    `🕐 Sana: ${dayLabel}\nQaysi vaqt oralig'ida yetkazib berish qulay?`,
    {
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "🌅 Ertalab (08-12)", callback_data: "ord_slot:m" },
            { text: "☀️ Tushdan keyin (12-17)", callback_data: "ord_slot:d" },
          ],
          [
            { text: "🌙 Kechqurun (17-21)", callback_data: "ord_slot:e" },
            { text: "🕐 Istalgan vaqt", callback_data: "ord_slot:a" },
          ],
        ],
      },
    }
  );
}

async function finalizeTelegramDraftOrder(
  botToken: string,
  chatId: number,
  senderName: string,
  deliveryDate?: string | null,
  deliverySlot?: string | null
): Promise<void> {
  const drafts = loadOrderDrafts();
  const draft = drafts[String(chatId)];
  const link = await resolveCustomerByTelegramChatId(chatId);
  if (!link || link.linkStatus !== "linked" || !link.customerId) {
    await sendTelegramDirectMessage(botToken, chatId, "Buyurtma berish uchun avval hisobingizni do'konga ulang.");
    return;
  }
  if (!draft || draft.items.length === 0) {
    await sendTelegramDirectMessage(botToken, chatId, "Buyurtma savati bo'sh. Mahsulot tanlang.");
    return;
  }
  const custs = await listLocalCustomers();
  const c = custs.find((x) => x.id === link.customerId);
  const chosenDate = deliveryDate || draft.deliveryDate || localDateISO();
  const chosenSlot = deliverySlot || draft.deliverySlot || "Istalgan vaqt";
  const created = await createLocalTelegramOrder({
    customer_id: link.customerId,
    customer_name: c?.name || senderName,
    customer_phone: c?.phone ?? null,
    telegram_chat_id: chatId,
    items: draft.items,
    delivery_date: chosenDate,
    delivery_slot: chosenSlot,
  });
  delete drafts[String(chatId)];
  saveOrderDrafts(drafts);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("savdopro:telegram-order", { detail: created }));
  }
  const summaryLines = created.items.map((it) => `  • ${it.product_name} × ${it.quantity} ${it.unit}`);
  notifyNewTelegramOrderNative(
    created.customer_name,
    summaryLines.join("\n"),
    fmtMoney(created.total_amount)
  );
  notifyBossTelegramEvent("Yangi Telegram Buyurtma!", [
    `👤 Mijoz: ${created.customer_name}`,
    `📅 Vaqti: ${chosenDate} · ${chosenSlot}`,
    `💰 Summa: ${fmtMoney(created.total_amount)}`,
    ...summaryLines,
  ]);
  const dayPretty = chosenDate === addDaysIso(0) ? `Bugun (${chosenDate})` : chosenDate === addDaysIso(1) ? `Ertaga (${chosenDate})` : chosenDate;
  await sendTelegramDirectMessage(
    botToken,
    chatId,
    `✅ Buyurtmangiz #${created.id.slice(0, 6)} do'kon kassasiga yuborildi!\n📅 Yetkazish: ${dayPretty} · ${chosenSlot}\n💰 Summa: ${fmtMoney(created.total_amount)}\n\nKassir tasdiqlashi bilan sizga xabar boradi. Agar fikringiz o'zgarsa, quyidan bekor qilishingiz mumkin:`,
    {
      replyMarkup: {
        inline_keyboard: [
          [{ text: `❌ Buyurtmani bekor qilish (#${created.id.slice(0, 6)})`, callback_data: `ord_cancel:${created.id.slice(0, 18)}` }],
        ],
      },
    }
  );
}

async function sendCustomerActiveOrdersList(botToken: string, chatId: number, customerId: string): Promise<void> {
  const all = await listLocalTelegramOrders("pending");
  const mine = all.filter((o) => o.customer_id === customerId || o.telegram_chat_id === chatId);
  if (mine.length === 0) {
    await sendTelegramDirectMessage(
      botToken,
      chatId,
      "📋 Hozircha kutilayotgan faol buyurtmalaringiz yo'q.\nYangi buyurtma berish uchun \"🛒 Buyurtma berish\" tugmasini bosing.",
      { replyMarkup: getCustomerBotKeyboard() }
    );
    return;
  }
  for (const ord of mine.slice(0, 5)) {
    const dayStr = ord.delivery_date || localDateISO(ord.created_at);
    const slotStr = ord.delivery_slot || "Istalgan vaqt";
    const lines = [
      `📦 Buyurtma #${ord.id.slice(0, 6)}`,
      `📅 Yetkazish: ${dayStr} · ${slotStr}`,
      ...ord.items.map((it) => `  • ${it.product_name}: ${it.quantity} ${it.unit} (${fmtMoney(it.total_price)})`),
      `💰 Jami: ${fmtMoney(ord.total_amount)}`,
    ];
    await sendTelegramDirectMessage(botToken, chatId, lines.join("\n"), {
      replyMarkup: {
        inline_keyboard: [
          [{ text: `❌ Bekor qilish (#${ord.id.slice(0, 6)})`, callback_data: `ord_cancel:${ord.id.slice(0, 18)}` }],
        ],
      },
    });
  }
}

function formatSignedBalanceText(balance: number): string {
  const num = Number(balance || 0);
  if (num > 0) return `${fmtMoney(num)} (qarz)`;
  if (num < 0) return `${fmtMoney(Math.abs(num))} (avans / haqdor)`;
  return `${fmtMoney(0)} (qarzsiz)`;
}

function getSalePaymentBadge(saleTotal: number, salePaid: number, saleDebt: number): string {
  if (saleDebt <= 0 && saleTotal > 0) return "💵 TO'LIQ TO'LANGAN (NAQD / CLICK)";
  if (salePaid <= 0 && saleDebt > 0) return "📌 NASIYA (QARZGA OLINGAN)";
  if (salePaid > 0 && saleDebt > 0) return "⚖️ QISMAN TO'LANGAN SAVDO";
  return "🧾 XARID";
}

/**
 * 4-QISM: SAVDODAN KEYINGI XABAR SHABLONI (Naqd, Click va Nasiya — to'liq tafsilot)
 */
export function formatSaleReceiptMessage(
  payload: SaleReceiptPayload,
  businessNameOverride?: string
): string {
  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";
  const dateStr = fmtDate(payload.date);

  const productLines = payload.items.map((item, idx) => {
    const unit = item.unit ? ` ${item.unit}` : "";
    return `${idx + 1}. ${item.name} — ${item.quantity}${unit} × ${fmtMoney(item.unitPrice)} = ${fmtMoney(item.lineTotal)}`;
  });

  let paymentMethodDetail = payload.paymentMethod;
  if (payload.splitCash && payload.splitClick) {
    paymentMethodDetail = `Naqd ${fmtMoney(payload.splitCash)}, Click ${fmtMoney(payload.splitClick)}`;
  }

  const badge = getSalePaymentBadge(payload.saleTotal, payload.salePaid, payload.saleDebt);

  const lines: string[] = [
    `🧾 SAVDOPRO — XARID CHEKI`,
    `${badge}`,
    ``,
    `Assalomu alaykum, hurmatli mijoz!`,
    ``,
    `Savdo №: ${payload.saleNumber}`,
    `Sana: ${dateStr}`,
  ];
  if (payload.branchName) lines.push(`Filial: ${payload.branchName}`);
  if (payload.cashierName) lines.push(`Kassir: ${payload.cashierName}`);
  lines.push(`To‘lov usuli: ${paymentMethodDetail}`);
  lines.push(``);
  lines.push(`📦 Mahsulotlar (${payload.items.length} xil):`);
  lines.push(...productLines);
  lines.push(``);
  if (payload.discountAmount && payload.discountAmount > 0) {
    lines.push(`Chegirma: -${fmtMoney(payload.discountAmount)}`);
  }
  lines.push(`Xarid jami: ${fmtMoney(payload.saleTotal)}`);
  lines.push(`Kassada to‘landi: ${fmtMoney(payload.salePaid)}`);
  lines.push(`Ushbu savdodan qolgan qarz: ${fmtMoney(payload.saleDebt)}`);
  if (payload.note) {
    lines.push(`Izoh: ${payload.note}`);
  }
  lines.push(``);
  lines.push(`📊 UMUMIY HISOB-KITOB`);
  lines.push(`Oldingi hisob: ${formatSignedBalanceText(payload.previousBalance)}`);
  lines.push(`Yangi savdo qarzi: +${fmtMoney(payload.newDebt)}`);
  lines.push(`Umumiy yakuniy hisob: ${formatSignedBalanceText(payload.currentBalance)}`);
  lines.push(``);
  lines.push(`Xaridingiz uchun rahmat! Istalgan payt pastdagi tugmalar orqali butun tarixingizni ko'rishingiz mumkin.`);
  lines.push(`${businessName}`);
  lines.push(`Dasturchi: MuzaffarZed`);

  return lines.join("\n");
}

/**
 * 5-QISM: TO'LOVDAN KEYINGI XABAR SHABLONI (Eski qarzdan to'lov — to'liq tafsilot)
 */
export function formatPaymentReceiptMessage(
  payload: PaymentReceiptPayload,
  businessNameOverride?: string
): string {
  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";
  const dateStr = fmtDate(payload.date);

  const lines = [
    `💰 SAVDOPRO — QARZ TO‘LOV CHEKI`,
    ``,
    `Assalomu alaykum!`,
    ``,
    `To‘lov muvaffaqiyatli qabul qilindi.`,
    `To‘lov №: ${payload.paymentNumber}`,
    `Sana: ${dateStr}`,
    `To‘lov usuli: ${payload.paymentMethod}`,
    ``,
    `To‘langan summa: ${fmtMoney(payload.paymentAmount)}`,
    `To‘lovdan oldingi hisob: ${formatSignedBalanceText(payload.previousBalance)}`,
    `To‘lovdan keyingi yakuniy hisob: ${formatSignedBalanceText(payload.currentBalance)}`,
    ``,
  ];

  if (payload.currentBalance <= 0) {
    lines.push(`✅ Qarzingiz to‘liq yopildi. To‘lov uchun rahmat!`);
    lines.push(``);
  }

  lines.push(`${businessName}`);
  lines.push(`Dasturchi: MuzaffarZed`);

  return lines.join("\n");
}

// ======================= MIJOZ TO'LIQ TARIXI & ESKILARINI YIG'ISH MOTORI =======================

export interface CustomerLedgerSnapshot {
  customer: LocalCustomer;
  sales: Array<LocalSale & { sale_items?: Array<{ product_name?: string; quantity: number; sell_price: number; total_price: number; unit?: string }> }>;
  payments: LocalPayment[];
  openingBalance: number;
  totalSalesCount: number;
  cashSalesCount: number;
  debtSalesCount: number;
  totalPurchased: number;
  totalPaidAtSale: number;
  totalDebtFromSales: number;
  totalDebtPayments: number;
  totalPaidOverall: number;
  currentBalance: number;
  lastActivityAt: string | null;
}

export function buildLedgerSnapshotFromData(
  customer: LocalCustomer,
  rawSales: LocalSale[],
  rawPayments: LocalPayment[]
): CustomerLedgerSnapshot {
  const sales = [...rawSales].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  // Only count standalone debt payments (sale_id === null); sale-time payments are already in sale.amount_paid!
  const payments = [...rawPayments]
    .filter((p) => !p.sale_id && !p.deleted_at)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  let cashSalesCount = 0;
  let debtSalesCount = 0;
  let totalPurchased = 0;
  let totalPaidAtSale = 0;
  let totalDebtFromSales = 0;

  for (const s of sales) {
    const t = Number(s.total_sale || 0);
    const p = Number(s.amount_paid || 0);
    const d = Number(s.remaining_debt || 0);
    totalPurchased += t;
    totalPaidAtSale += p;
    totalDebtFromSales += d;
    if (d > 0) debtSalesCount += 1;
    else cashSalesCount += 1;
  }

  const totalDebtPayments = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const openingBalance = Number(customer.opening_balance || 0);
  const currentBalance = Number(customer.balance || 0);

  const timestamps = [
    ...sales.map((s) => new Date(s.created_at).getTime()),
    ...payments.map((p) => new Date(p.created_at).getTime()),
  ].filter((t) => Number.isFinite(t) && t > 0);

  const lastActivityAt = timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null;

  return {
    customer,
    sales,
    payments,
    openingBalance,
    totalSalesCount: sales.length,
    cashSalesCount,
    debtSalesCount,
    totalPurchased,
    totalPaidAtSale,
    totalDebtFromSales,
    totalDebtPayments,
    totalPaidOverall: totalPaidAtSale + totalDebtPayments,
    currentBalance,
    lastActivityAt,
  };
}

export async function loadCustomerLedgerSnapshot(customerId: string): Promise<CustomerLedgerSnapshot | null> {
  let customer: LocalCustomer | undefined;
  try {
    const localCusts = await listLocalCustomers();
    customer = localCusts.find((c) => c.id === customerId);
  } catch {}

  let sales: CustomerLedgerSnapshot["sales"] = [];
  let payments: LocalPayment[] = [];

  try {
    sales = await listLocalSales({ customerId, includeRolledBack: false });
  } catch {}

  try {
    const allPays = await listLocalPayments({ customerId });
    payments = allPays.filter((p) => !p.sale_id && !p.deleted_at);
  } catch {}

  // Agar lokal bazada mijoz topilmasa — Supabase zaxiradan o'qish
  if (!customer) {
    try {
      const { data: custRow } = await supabase
        .from("customers")
        .select("*")
        .eq("id", customerId)
        .maybeSingle();
      if (custRow) {
        customer = custRow as unknown as LocalCustomer;
      }
    } catch {}
  }

  if (!customer) return null;

  if (sales.length === 0) {
    try {
      const { data: sbSales } = await supabase
        .from("sales")
        .select("*, sale_items(*, products(name, unit))")
        .eq("customer_id", customerId)
        .neq("status", "rolled_back")
        .order("created_at", { ascending: false });
      if (Array.isArray(sbSales) && sbSales.length > 0) {
        sales = sbSales.map((s) => {
          const rec = s as Record<string, unknown>;
          const rawItems = Array.isArray(rec.sale_items) ? (rec.sale_items as Array<Record<string, unknown>>) : [];
          return {
            ...(rec as unknown as LocalSale),
            items: rawItems.map((it) => {
              const prod = (it.products as { name?: string; unit?: string } | null) || null;
              return {
                id: String(it.id || ""),
                product_id: String(it.product_id || ""),
                product_name: String(it.product_name || prod?.name || "Mahsulot"),
                category: null,
                unit: String(it.unit || prod?.unit || "dona"),
                quantity: Number(it.quantity || 0),
                sell_price: Number(it.sell_price || 0),
                cost_price: Number(it.cost_price || 0),
                total_price: Number(it.total_price || 0),
                total_cost: Number(it.total_cost || 0),
              };
            }),
          };
        });
      }
    } catch {}
  }

  if (payments.length === 0) {
    try {
      const { data: sbPays } = await supabase
        .from("payments")
        .select("*")
        .eq("customer_id", customerId)
        .order("created_at", { ascending: false });
      if (Array.isArray(sbPays) && sbPays.length > 0) {
        payments = sbPays as unknown as LocalPayment[];
      }
    } catch {}
  }

  // Saralash: eng yangisi yuqorida (tarixni ko'rish qulayligi uchun)
  sales.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  payments = payments
    .filter((p) => !p.sale_id && !p.deleted_at)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  let cashSalesCount = 0;
  let debtSalesCount = 0;
  let totalPurchased = 0;
  let totalPaidAtSale = 0;
  let totalDebtFromSales = 0;

  for (const s of sales) {
    const t = Number(s.total_sale || 0);
    const p = Number(s.amount_paid || 0);
    const d = Number(s.remaining_debt || 0);
    totalPurchased += t;
    totalPaidAtSale += p;
    totalDebtFromSales += d;
    if (d > 0) debtSalesCount += 1;
    else cashSalesCount += 1;
  }

  const totalDebtPayments = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const openingBalance = Number(customer.opening_balance || 0);
  const currentBalance = Number(customer.balance || 0);

  const timestamps = [
    ...sales.map((s) => new Date(s.created_at).getTime()),
    ...payments.map((p) => new Date(p.created_at).getTime()),
  ].filter((t) => Number.isFinite(t) && t > 0);

  const lastActivityAt = timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null;

  return {
    customer,
    sales,
    payments,
    openingBalance,
    totalSalesCount: sales.length,
    cashSalesCount,
    debtSalesCount,
    totalPurchased,
    totalPaidAtSale,
    totalDebtFromSales,
    totalDebtPayments,
    totalPaidOverall: totalPaidAtSale + totalDebtPayments,
    currentBalance,
    lastActivityAt,
  };
}

function formatPaymentMethodLabel(sale: LocalSale): string {
  if (sale.payment_method === "split") {
    const parts: string[] = [];
    if (Number(sale.cash_paid || 0) > 0) parts.push(`Naqd ${fmtMoney(sale.cash_paid)}`);
    if (Number(sale.click_paid || 0) > 0) parts.push(`Click ${fmtMoney(sale.click_paid)}`);
    return parts.length > 0 ? parts.join(" + ") : "Bo'lib to'lov";
  }
  return sale.payment_method === "click" ? "Click" : "Naqd";
}

function getSaleItemsNormalized(
  sale: CustomerLedgerSnapshot["sales"][number]
): Array<{ name: string; quantity: number; unit: string; unitPrice: number; totalPrice: number }> {
  const src = Array.isArray(sale.items) && sale.items.length > 0 ? sale.items : sale.sale_items || [];
  return src.map((it) => {
    const qty = Number(it.quantity || 0);
    const totalPrice = Number(it.total_price || 0);
    const unitPrice = Number(it.sell_price || (qty > 0 ? Math.round(totalPrice / qty) : 0));
    return {
      name: String(it.product_name || "Mahsulot"),
      quantity: qty,
      unit: String(it.unit || "dona"),
      unitPrice,
      totalPrice,
    };
  });
}

export async function buildCustomerBalanceMessage(
  customerId: string,
  businessNameOverride?: string,
  snapshotOverride?: CustomerLedgerSnapshot
): Promise<string | null> {
  const snap = snapshotOverride ?? (await loadCustomerLedgerSnapshot(customerId));
  if (!snap) return null;

  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";
  const bal = snap.currentBalance;

  const lines: string[] = [
    `📊 ${businessName} — SHAXSIY HISOB VA QARZ`,
    ``,
    `Hurmatli ${snap.customer.name}!`,
    ``,
    `💰 Joriy yakuniy hisob: ${formatSignedBalanceText(bal)}`,
    bal > 0
      ? `🔴 Sizda ochiq qarz mavjud. Iltimos, o'z vaqtida yopishni unutmang.`
      : bal < 0
        ? `💙 Sizda oldindan to'langan avans mablag'i mavjud.`
        : `🟢 Sizda qarzdorlik mavjud emas. Rahmat!`,
    ``,
    `📈 UMUMIY KO'RSATKICHLAR:`,
  ];

  if (snap.openingBalance !== 0) {
    lines.push(`• Boshlang'ich qoldiq: ${formatSignedBalanceText(snap.openingBalance)}`);
  }
  lines.push(`• Jami xaridlar soni: ${snap.totalSalesCount} ta (${snap.cashSalesCount} naqd/click, ${snap.debtSalesCount} nasiya)`);
  lines.push(`• Jami olingan tovar summasi: ${fmtMoney(snap.totalPurchased)}`);
  lines.push(`• Kassada to'langan (naqd/click): ${fmtMoney(snap.totalPaidAtSale)}`);
  lines.push(`• Eski qarzdan to'lovlar (${snap.payments.length} marta): ${fmtMoney(snap.totalDebtPayments)}`);
  lines.push(`• Jami to'lagan summangiz: ${fmtMoney(snap.totalPaidOverall)}`);
  if (snap.lastActivityAt) {
    lines.push(`• Oxirgi harakat: ${fmtDate(new Date(snap.lastActivityAt))}`);
  }
  lines.push(``);
  lines.push(`👇 Pastdagi tugmalardan xaridlar va to'lovlarning to'liq ro'yxatini ko'ring.`);
  lines.push(`Dasturchi: MuzaffarZed`);

  return lines.join("\n");
}

export async function buildCustomerSalesText(
  customerId: string,
  businessNameOverride?: string,
  snapshotOverride?: CustomerLedgerSnapshot
): Promise<string | null> {
  const snap = snapshotOverride ?? (await loadCustomerLedgerSnapshot(customerId));
  if (!snap) return null;

  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";

  if (snap.sales.length === 0) {
    return [
      `🧾 ${businessName} — XARIDLAR TARIXI`,
      ``,
      `Mijoz: ${snap.customer.name}`,
      `Hozircha xaridlar tarixi mavjud emas.`,
      ``,
      `💰 Joriy hisob: ${formatSignedBalanceText(snap.currentBalance)}`,
      `Dasturchi: MuzaffarZed`,
    ].join("\n");
  }

  const blocks: string[] = [
    [
      `🧾 ${businessName} — BARCHA XARIDLAR TARIXI`,
      `Mijoz: ${snap.customer.name}`,
      `Jami: ${snap.totalSalesCount} ta xarid · Summa: ${fmtMoney(snap.totalPurchased)}`,
      `💵 Naqd/Click to'langan: ${fmtMoney(snap.totalPaidAtSale)} · 📌 Nasiya: ${fmtMoney(snap.totalDebtFromSales)}`,
      `💰 Joriy qarz: ${formatSignedBalanceText(snap.currentBalance)}`,
    ].join("\n"),
  ];

  snap.sales.forEach((sale, idx) => {
    const no = snap.sales.length - idx;
    const total = Number(sale.total_sale || 0);
    const paid = Number(sale.amount_paid || 0);
    const debt = Number(sale.remaining_debt || 0);
    const badge = debt <= 0 ? "💵 Naqd/Click" : paid <= 0 ? "📌 Nasiya" : "⚖️ Qisman to'lov";
    const items = getSaleItemsNormalized(sale);

    const sLines: string[] = [
      `━━━━━━━━━━━━━━━━━━`,
      `#${no} · ${fmtDate(new Date(sale.created_at))} · ${badge}`,
      `Chek №: ${sale.id.slice(0, 8)} · Usul: ${formatPaymentMethodLabel(sale)}`,
    ];

    if (items.length > 0) {
      sLines.push(`Tovarlar:`);
      for (const it of items) {
        sLines.push(`  • ${it.name}: ${it.quantity} ${it.unit} × ${fmtMoney(it.unitPrice)} = ${fmtMoney(it.totalPrice)}`);
      }
    }
    if (Number(sale.discount_amount || 0) > 0) {
      sLines.push(`Chegirma: -${fmtMoney(sale.discount_amount)}`);
    }
    sLines.push(`Jami: ${fmtMoney(total)} | To'landi: ${fmtMoney(paid)} | Qarz: ${fmtMoney(debt)}`);
    if (sale.note) sLines.push(`Izoh: ${sale.note}`);
    blocks.push(sLines.join("\n"));
  });

  blocks.push(`Dasturchi: MuzaffarZed`);
  return blocks.join("\n\n");
}

export async function buildCustomerPaymentsText(
  customerId: string,
  businessNameOverride?: string,
  snapshotOverride?: CustomerLedgerSnapshot
): Promise<string | null> {
  const snap = snapshotOverride ?? (await loadCustomerLedgerSnapshot(customerId));
  if (!snap) return null;

  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";

  if (snap.payments.length === 0) {
    return [
      `💰 ${businessName} — QARZ TO'LOVLARI TARIXI`,
      ``,
      `Mijoz: ${snap.customer.name}`,
      `Hozircha alohida qarz to'lovlari qayd etilmagan.`,
      `(Savdo paytidagi naqd/click to'lovlar Xaridlar tarixida ko'rinadi)`,
      ``,
      `💰 Joriy hisob: ${formatSignedBalanceText(snap.currentBalance)}`,
      `Dasturchi: MuzaffarZed`,
    ].join("\n");
  }

  const blocks: string[] = [
    [
      `💰 ${businessName} — ESKI QARZ TO'LOVLARI TARIXI`,
      `Mijoz: ${snap.customer.name}`,
      `Jami to'lovlar: ${snap.payments.length} ta · Summa: ${fmtMoney(snap.totalDebtPayments)}`,
      `💰 Joriy hisob: ${formatSignedBalanceText(snap.currentBalance)}`,
    ].join("\n"),
  ];

  snap.payments.forEach((pay, idx) => {
    const no = snap.payments.length - idx;
    const methodLabel = pay.method === "click" ? "Click" : "Naqd";
    const pLines: string[] = [
      `━━━━━━━━━━━━━━━━━━`,
      `#${no} · ${fmtDate(new Date(pay.created_at))}`,
      `Summa: ${fmtMoney(pay.amount)} (${methodLabel})`,
    ];
    if (pay.worker_name) pLines.push(`Qabul qildi: ${pay.worker_name}`);
    if (pay.note) pLines.push(`Izoh: ${pay.note}`);
    blocks.push(pLines.join("\n"));
  });

  blocks.push(`Dasturchi: MuzaffarZed`);
  return blocks.join("\n\n");
}

export async function buildCustomerFullHistoryText(
  customerId: string,
  businessNameOverride?: string,
  snapshotOverride?: CustomerLedgerSnapshot
): Promise<string | null> {
  const snap = snapshotOverride ?? (await loadCustomerLedgerSnapshot(customerId));
  if (!snap) return null;

  const settings = loadTelegramSettings();
  const businessName = businessNameOverride || settings.businessName || "SavdoPro";

  type LedgerEvent =
    | { kind: "sale"; ts: number; sale: CustomerLedgerSnapshot["sales"][number] }
    | { kind: "payment"; ts: number; payment: LocalPayment };

  const events: LedgerEvent[] = [
    ...snap.sales.map((sale) => ({
      kind: "sale" as const,
      ts: new Date(sale.created_at).getTime(),
      sale,
    })),
    ...snap.payments.map((payment) => ({
      kind: "payment" as const,
      ts: new Date(payment.created_at).getTime(),
      payment,
    })),
  ].sort((a, b) => b.ts - a.ts);

  const headerLines = [
    `📜 ${businessName} — MIJOZNING TO'LIQ TARIXI`,
    `👤 Mijoz: ${snap.customer.name}${snap.customer.phone ? ` (${snap.customer.phone})` : ""}`,
    ``,
    `📊 UMUMIY HISOBOT:`,
    ...(snap.openingBalance !== 0 ? [`• Boshlang'ich hisob: ${formatSignedBalanceText(snap.openingBalance)}`] : []),
    `• Xaridlar: ${snap.totalSalesCount} ta (${snap.cashSalesCount} naqd/click, ${snap.debtSalesCount} nasiya)`,
    `• Jami olingan mahsulot: ${fmtMoney(snap.totalPurchased)}`,
    `• Kassada to'langan: ${fmtMoney(snap.totalPaidAtSale)}`,
    `• Qarzdan to'lovlar: ${snap.payments.length} ta — ${fmtMoney(snap.totalDebtPayments)}`,
    `• Jami to'langan: ${fmtMoney(snap.totalPaidOverall)}`,
    `• 💰 YAKUNIY HISOB: ${formatSignedBalanceText(snap.currentBalance)}`,
  ];

  if (events.length === 0) {
    headerLines.push(``, `Hozircha xarid yoki to'lov operatsiyalari yo'q.`, `Dasturchi: MuzaffarZed`);
    return headerLines.join("\n");
  }

  const blocks: string[] = [headerLines.join("\n")];

  events.forEach((ev, idx) => {
    const no = events.length - idx;
    if (ev.kind === "sale") {
      const s = ev.sale;
      const total = Number(s.total_sale || 0);
      const paid = Number(s.amount_paid || 0);
      const debt = Number(s.remaining_debt || 0);
      const badge = debt <= 0 ? "💵 NAQD/CLICK XARID" : paid <= 0 ? "📌 NASIYA XARID" : "⚖️ QISMAN XARID";
      const items = getSaleItemsNormalized(s);
      const lines: string[] = [
        `━━━━━━━━━━━━━━━━━━`,
        `[${no}] ${badge} · ${fmtDate(new Date(s.created_at))}`,
        `Chek: #${s.id.slice(0, 8)} · Usul: ${formatPaymentMethodLabel(s)}`,
      ];
      for (const it of items) {
        lines.push(`  • ${it.name} — ${it.quantity} ${it.unit} × ${fmtMoney(it.unitPrice)} = ${fmtMoney(it.totalPrice)}`);
      }
      if (Number(s.discount_amount || 0) > 0) {
        lines.push(`Chegirma: -${fmtMoney(s.discount_amount)}`);
      }
      lines.push(`Jami: ${fmtMoney(total)} | To'landi: ${fmtMoney(paid)} | Qarz: ${fmtMoney(debt)}`);
      if (s.note) lines.push(`Izoh: ${s.note}`);
      blocks.push(lines.join("\n"));
    } else {
      const p = ev.payment;
      const methodLabel = p.method === "click" ? "Click" : "Naqd";
      const lines: string[] = [
        `━━━━━━━━━━━━━━━━━━`,
        `[${no}] 💰 QARZDAN TO'LOV · ${fmtDate(new Date(p.created_at))}`,
        `To'landi: +${fmtMoney(p.amount)} (${methodLabel})`,
      ];
      if (p.note) lines.push(`Izoh: ${p.note}`);
      blocks.push(lines.join("\n"));
    }
  });

  blocks.push(`Dasturchi: MuzaffarZed · ${businessName}`);
  return blocks.join("\n\n");
}

export function splitTelegramTextChunks(text: string, maxLen = 3850): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const blocks = trimmed.split(/\n\n+/);
  const rawChunks: string[] = [];
  let current = "";

  const pushPiece = (piece: string) => {
    if (!piece) return;
    if (current && current.length + 2 + piece.length > maxLen) {
      rawChunks.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  };

  for (const block of blocks) {
    if (block.length <= maxLen) {
      pushPiece(block);
    } else {
      // Juda uzun blok bo'lsa satr bo'yicha bo'lamiz
      if (current) {
        rawChunks.push(current);
        current = "";
      }
      const lines = block.split("\n");
      let lineBuf = "";
      for (const line of lines) {
        if (lineBuf && lineBuf.length + 1 + line.length > maxLen) {
          rawChunks.push(lineBuf);
          lineBuf = line;
        } else {
          lineBuf = lineBuf ? `${lineBuf}\n${line}` : line;
        }
      }
      if (lineBuf) rawChunks.push(lineBuf);
    }
  }
  if (current) rawChunks.push(current);

  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map((chunk, i) => `📄 (${i + 1}/${rawChunks.length}-qism)\n${chunk}`);
}

export async function sendChunkedTelegramMessage(
  botToken: string,
  chatId: number,
  text: string,
  options?: { replyMarkup?: Record<string, unknown> }
): Promise<{ ok: boolean; messageId?: number; error?: string; chunksSent?: number }> {
  const chunks = splitTelegramTextChunks(text, 3850);
  if (chunks.length === 0) return { ok: false, error: "Xabar matni bo'sh" };

  let lastMsgId: number | undefined;
  let sentCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const res = await sendTelegramDirectMessage(botToken, chatId, chunks[i], {
      replyMarkup: isLast ? options?.replyMarkup : undefined,
    });
    if (!res.ok) {
      return { ok: false, error: res.error, messageId: lastMsgId, chunksSent: sentCount };
    }
    lastMsgId = res.messageId;
    sentCount += 1;
  }

  return { ok: true, messageId: lastMsgId, chunksSent: sentCount };
}

export async function sendCustomerFullHistoryToTelegram(
  customerId: string
): Promise<{ ok: boolean; error?: string; chunksSent?: number }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) {
    return { ok: false, error: "Telegram Bot tokeni sozlanmagan" };
  }
  const link = await getCustomerTelegramLink(customerId);
  if (link.linkStatus !== "linked" || !link.telegramChatId) {
    return { ok: false, error: "Mijoz Telegram botga ulanmagan" };
  }

  const fullText = await buildCustomerFullHistoryText(customerId, settings.businessName);
  if (!fullText) {
    return { ok: false, error: "Mijoz ma'lumotlari topilmadi" };
  }

  const snap = await loadCustomerLedgerSnapshot(customerId);
  const res = await enqueueAndSendTelegramMessage({
    customerId,
    customerName: snap?.customer.name,
    eventType: "history",
    telegramChatId: link.telegramChatId,
    formattedText: fullText,
    idempotencyKey: `hist-${customerId}-${Date.now()}`,
  });

  return res.sent
    ? { ok: true }
    : { ok: false, error: res.error || "Telegramga yuborishda xatolik" };
}

export async function sendCustomerDebtReminderToTelegram(
  customerId: string,
  customNote?: string
): Promise<{ ok: boolean; error?: string }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) {
    return { ok: false, error: "Telegram Bot tokeni sozlanmagan" };
  }
  const link = await getCustomerTelegramLink(customerId);
  if (link.linkStatus !== "linked" || !link.telegramChatId) {
    return { ok: false, error: "Mijoz Telegram botga ulanmagan" };
  }

  const snap = await loadCustomerLedgerSnapshot(customerId);
  if (!snap) return { ok: false, error: "Mijoz topilmadi" };

  const businessName = settings.businessName || "SavdoPro";
  const msg = [
    `🔔 ${businessName} — QARZDORLIK ESLATMASI`,
    ``,
    `Assalomu alaykum, hurmatli ${snap.customer.name}!`,
    ``,
    `Eslatib o'tamiz: do'konimizda sizning nomingizda ${fmtMoney(snap.currentBalance)} miqdorida ochiq qarz mavjud.`,
    snap.lastActivityAt ? `Oxirgi harakat sanasi: ${fmtDate(new Date(snap.lastActivityAt))}` : ``,
    customNote ? `Izoh: ${customNote}` : ``,
    ``,
    `📜 Barcha olgan tovarlaringiz va to'lovlar tarixini tekshirish uchun pastdagi "📜 To'liq tarix" tugmasini bosing.`,
    `Imkon qadar tezroq hisob-kitob qilishingizni so'raymiz. Rahmat!`,
    `${businessName}`,
    `Dasturchi: MuzaffarZed`,
  ]
    .filter((l) => l !== "")
    .join("\n");

  const res = await enqueueAndSendTelegramMessage({
    customerId,
    customerName: snap.customer.name,
    eventType: "reminder",
    telegramChatId: link.telegramChatId,
    formattedText: msg,
    idempotencyKey: `rem-${customerId}-${new Date().toISOString().slice(0, 13)}`,
  });

  return res.sent ? { ok: true } : { ok: false, error: res.error || "Yuborilmadi" };
}

// ======================= TELEGRAM DISPATCHER & OUTBOX QUEUE =======================

/**
 * Telegram bot orqali to'g'ridan-to'g'ri xabar yuborish
 */
export async function sendTelegramDirectMessage(
  botToken: string,
  chatId: number,
  text: string,
  options?: { replyMarkup?: Record<string, unknown> }
): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  if (!botToken || !chatId) {
    return { ok: false, error: "Bot tokeni yoki Chat ID kiritilmagan" };
  }

  try {
    const bodyPayload: Record<string, unknown> = {
      chat_id: chatId,
      text: text,
    };
    if (options?.replyMarkup) {
      bodyPayload.reply_markup = options.replyMarkup;
    }

    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken.trim()}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      },
      9000
    );

    const data = await res.json();
    if (res.ok && data.ok) {
      return { ok: true, messageId: data.result?.message_id };
    }
    return { ok: false, error: data.description || "Telegram API xatolik berdi" };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Tranzaksiyani to'xtatmaydigan (Non-blocking) xabar navbati va jo'natish
 */
export async function enqueueAndSendTelegramMessage(
  msg: Omit<TelegramOutboxMessage, "id" | "createdAt" | "attemptCount" | "status">
): Promise<{ enqueued: boolean; sent: boolean; error?: string }> {
  const settings = loadTelegramSettings();
  const id = `MSG-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const outbox = loadLocalOutbox();

  // Idempotency tekshiruvi — bir xil savdo yoki to'lov ikki marta yuborilmasin
  const exists = outbox.find((m) => m.idempotencyKey === msg.idempotencyKey);
  if (exists && exists.status === "sent") {
    return { enqueued: true, sent: true };
  }

  const outboxEntry: TelegramOutboxMessage = {
    ...msg,
    id,
    attemptCount: 1,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  outbox.unshift(outboxEntry);
  saveLocalOutbox(outbox);

  // Supabase telegram_messages jadvaliga ham saqlashga urinish
  try {
    await supabase.from("telegram_messages" as never).insert({
      id,
      customer_id: msg.customerId || null,
      sale_id: msg.saleId || null,
      payment_id: msg.paymentId || null,
      event_type: msg.eventType,
      telegram_chat_id: msg.telegramChatId,
      status: "pending",
      formatted_text: msg.formattedText,
      attempt_count: 1,
      idempotency_key: msg.idempotencyKey,
      created_at: outboxEntry.createdAt,
    } as never);
  } catch {}

  // Fon rejimida darhol jo'natish (Non-blocking) + katta tarixni bo'lib yuborish + mijoz klaviaturasi
  if (settings.botToken && msg.telegramChatId) {
    try {
      const replyMarkup = msg.eventType !== "test" ? getCustomerBotKeyboard() : undefined;
      const sendRes = await sendChunkedTelegramMessage(
        settings.botToken,
        msg.telegramChatId,
        msg.formattedText,
        { replyMarkup }
      );
      const updatedOutbox = loadLocalOutbox();
      const item = updatedOutbox.find((m) => m.id === id);

      if (sendRes.ok) {
        if (item) {
          item.status = "sent";
          item.sentAt = new Date().toISOString();
          item.telegramMessageId = sendRes.messageId;
          saveLocalOutbox(updatedOutbox);
        }
        try {
          await supabase
            .from("telegram_messages" as never)
            .update({
              status: "sent",
              sent_at: new Date().toISOString(),
              telegram_message_id: sendRes.messageId,
            } as never)
            .eq("id", id);
        } catch {}

        return { enqueued: true, sent: true };
      } else {
        if (item) {
          item.status = "failed";
          item.lastError = sendRes.error;
          saveLocalOutbox(updatedOutbox);
        }
        try {
          await supabase
            .from("telegram_messages" as never)
            .update({
              status: "failed",
              last_error: sendRes.error,
            } as never)
            .eq("id", id);
        } catch {}

        return { enqueued: true, sent: false, error: sendRes.error };
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      return { enqueued: true, sent: false, error: errorMsg };
    }
  }

  return { enqueued: true, sent: false, error: "Bot tokeni sozlanmagan yoki Chat ID yo'q" };
}

/**
 * Xabarni qayta yuborish (Resend)
 */
export async function resendTelegramMessage(
  messageId: string
): Promise<{ ok: boolean; error?: string }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) {
    return { ok: false, error: "Bot token sozlanmagan" };
  }

  const outbox = loadLocalOutbox();
  const msg = outbox.find((m) => m.id === messageId);
  if (!msg) {
    return { ok: false, error: "Xabar topilmadi" };
  }

  msg.attemptCount = (msg.attemptCount || 0) + 1;
  const replyMarkup = msg.eventType !== "test" ? getCustomerBotKeyboard() : undefined;
  const sendRes = await sendChunkedTelegramMessage(
    settings.botToken,
    msg.telegramChatId,
    msg.formattedText,
    { replyMarkup }
  );

  if (sendRes.ok) {
    msg.status = "sent";
    msg.sentAt = new Date().toISOString();
    msg.lastError = null;
    msg.telegramMessageId = sendRes.messageId;
    saveLocalOutbox(outbox);

    try {
      await supabase
        .from("telegram_messages" as never)
        .update({
          status: "sent",
          sent_at: msg.sentAt,
          attempt_count: msg.attemptCount,
          telegram_message_id: sendRes.messageId,
          last_error: null,
        } as never)
        .eq("id", messageId);
    } catch {}

    return { ok: true };
  } else {
    msg.status = "failed";
    msg.lastError = sendRes.error;
    saveLocalOutbox(outbox);

    try {
      await supabase
        .from("telegram_messages" as never)
        .update({
          status: "failed",
          attempt_count: msg.attemptCount,
          last_error: sendRes.error,
        } as never)
        .eq("id", messageId);
    } catch {}

    return { ok: false, error: sendRes.error };
  }
}

// ==============================================================================
// TELEGRAM BOT LONG-POLLING VA AVTOMATIK JAVOB BERISH MOTOR (ZERO-LAG BOT ENGINE)
// ==============================================================================

let isPollingActive = false;
let pollingStartedAt = 0;
let activePollerConsumers = 0;
let singletonStopFn: (() => void) | null = null;
let activePollAbort: AbortController | null = null;
let intentionalPollAbort = false;
let consecutivePollErrors = 0;
let bufferedDeferredUpdates: Array<{
  update_id: number;
  callback_query?: {
    id: string;
    from: { id: number; username?: string; first_name?: string };
    message?: { chat: { id: number } };
    data?: string;
  };
  message?: {
    message_id: number;
    chat: { id: number; username?: string; first_name?: string; last_name?: string };
    from?: { id: number; username?: string; first_name?: string };
    text?: string;
    date: number;
  };
  edited_message?: {
    message_id: number;
    chat: { id: number; username?: string; first_name?: string; last_name?: string };
    from?: { id: number; username?: string; first_name?: string };
    text?: string;
    date: number;
  };
}> = [];

function abortActiveTelegramPoll(): void {
  if (activePollAbort) {
    intentionalPollAbort = true;
    try {
      activePollAbort.abort();
    } catch {}
    activePollAbort = null;
  }
}

function normalizeBotCommandText(raw: string): string {
  return raw
    .replace(/\uFE0F/g, "")
    .replace(/[\u200B-\u200D]/g, "")
    .replace(/[‘’`ʻʼ´]/g, "'")
    .trim()
    .toLowerCase();
}

/**
 * Telegram Bot yangilanishlarini (getUpdates) so'rab olish va avtomatik javob berish
 */
export async function verifyTelegramBotToken(botToken: string): Promise<{
  ok: boolean;
  username?: string;
  firstName?: string;
  error?: string;
}> {
  const token = botToken.trim();
  if (!token || !token.includes(":")) {
    return { ok: false, error: "Bot token formati noto'g'ri (masalan: 123456:ABC...)" };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = (await res.json()) as {
      ok: boolean;
      result?: { username?: string; first_name?: string };
      description?: string;
    };
    if (!res.ok || !data.ok || !data.result) {
      return { ok: false, error: data.description || "Bot token yaroqsiz" };
    }
    // Agar oldin webhook o'rnatilgan bo'lsa getUpdates ishlashi uchun webhookni o'chiramiz
    try {
      await fetch(`https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`);
    } catch {}
    return {
      ok: true,
      username: data.result.username || "",
      firstName: data.result.first_name || "",
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Telegram API ga ulanib bo'lmadi",
    };
  }
}

export async function flushNativePendingTelegramOrders(): Promise<number> {
  if (typeof window === "undefined") return 0;
  const bridge = getNativeBridge();
  if (!bridge?.consumePendingTelegramOrders) return 0;
  let imported = 0;
  try {
    const raw = bridge.consumePendingTelegramOrders();
    if (!raw || raw === "[]") return 0;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    for (const item of arr) {
      if (!item) continue;
      if (item.__action === "cancel") {
        const cancelled = await cancelCustomerTelegramOrder(
          Number(item.telegram_chat_id || 0),
          item.order_id ? String(item.order_id) : null
        );
        if (cancelled) {
          imported += 1;
          window.dispatchEvent(new CustomEvent("savdopro:telegram-order", { detail: cancelled }));
        }
        continue;
      }
      if (!Array.isArray(item.items) || item.items.length === 0) continue;
      const created = await createLocalTelegramOrder({
        id: item.id ? String(item.id) : undefined,
        customer_id: String(item.customer_id || ""),
        customer_name: String(item.customer_name || "Telegram Mijoz"),
        customer_phone: item.customer_phone ? String(item.customer_phone) : null,
        telegram_chat_id: Number(item.telegram_chat_id || 0),
        items: item.items,
        delivery_date: item.delivery_date ? String(item.delivery_date) : null,
        delivery_slot: item.delivery_slot ? String(item.delivery_slot) : null,
      });
      imported += 1;
      window.dispatchEvent(new CustomEvent("savdopro:telegram-order", { detail: created }));
    }
  } catch (err) {
    console.warn("flushNativePendingTelegramOrders error:", err);
  }
  return imported;
}

export async function pollTelegramBotUpdates(options?: { longPoll?: boolean }): Promise<{
  processed: number;
  boundCustomerIds: string[];
}> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) {
    return { processed: 0, boundCustomerIds: [] };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { processed: 0, boundCustomerIds: [] };
  }

  // Agar 24/7 Cloud Webhook faol bo'lsa, getUpdates/deleteWebhook chaqirmaymiz — faqat bog'langanlarni tortib olamiz
  if (settings.cloudWebhookEnabled) {
    const bound = await pullCloudTelegramLinks();
    if (bound.length > 0) {
      void syncTelegramBotStateToCloud();
    }
    consecutivePollErrors = 0;
    updateTelegramPollHealth({
      lastPollAt: new Date().toISOString(),
      lastOkAt: new Date().toISOString(),
      lastError: null,
    });
    return { processed: bound.length, boundCustomerIds: bound };
  }

  const useLongPoll = Boolean(options?.longPoll);
  const lockWindowMs = useLongPoll ? 20000 : 10000;
  const nowMs = Date.now();
  if (isPollingActive && nowMs - pollingStartedAt < lockWindowMs) {
    return { processed: 0, boundCustomerIds: [] };
  }

  isPollingActive = true;
  pollingStartedAt = nowMs;
  const boundCustomerIds: string[] = [];
  let processedCount = 0;

  type TgUpdateItem = {
    update_id: number;
    callback_query?: {
      id: string;
      from: { id: number; username?: string; first_name?: string };
      message?: { chat: { id: number } };
      data?: string;
    };
    message?: {
      message_id: number;
      chat: { id: number; username?: string; first_name?: string; last_name?: string };
      from?: { id: number; username?: string; first_name?: string };
      text?: string;
      date: number;
    };
    edited_message?: {
      message_id: number;
      chat: { id: number; username?: string; first_name?: string; last_name?: string };
      from?: { id: number; username?: string; first_name?: string };
      text?: string;
      date: number;
    };
  };

  try {
    // Fon Android xizmati qabul qilgan buyurtmalarni ham darhol mahalliy kassaga yuklaymiz
    await flushNativePendingTelegramOrders();

    // Fon Android xizmatidan JSga uzatilgan buyruqlar/linklarni xavfsiz buferga yig'amiz (409 bo'lsa ham yo'qolmaydi)
    try {
      const pendingRaw = getNativeBridge()?.consumePendingTelegramUpdates?.();
      if (pendingRaw && pendingRaw !== "[]") {
        const parsedPending = JSON.parse(pendingRaw);
        if (Array.isArray(parsedPending)) {
          for (const item of parsedPending) {
            if (item && typeof item.update_id === "number" && !bufferedDeferredUpdates.some((b) => b.update_id === item.update_id)) {
              bufferedDeferredUpdates.push(item as TgUpdateItem);
            }
          }
        }
      }
    } catch {}

    const lastUpdateId = getLastUpdateId();
    const offset = lastUpdateId > 0 ? lastUpdateId + 1 : 0;
    const tgTimeout = useLongPoll ? 4 : 1;
    const fetchTimeoutMs = useLongPoll ? 7500 : 6000;
    const url = `https://api.telegram.org/bot${settings.botToken.trim()}/getUpdates?offset=${offset}&limit=20&timeout=${tgTimeout}`;
    updateTelegramPollHealth({ lastPollAt: new Date().toISOString() });

    intentionalPollAbort = false;
    const pollCtrl = new AbortController();
    activePollAbort = pollCtrl;
    const timer = setTimeout(() => pollCtrl.abort(), fetchTimeoutMs);
    let liveUpdates: TgUpdateItem[] = [];
    let res: Response | null = null;
    try {
      res = await fetch(url, { signal: pollCtrl.signal });
    } finally {
      clearTimeout(timer);
      if (activePollAbort === pollCtrl) activePollAbort = null;
    }

    if (res.status === 409) {
      // Boshqa qurilma yoki fon xizmati bilan qisqa to'qnashuv: webhookni tekshiramiz, darhol xato chiqarmaymiz
      try {
        await fetchWithTimeout(
          `https://api.telegram.org/bot${settings.botToken.trim()}/deleteWebhook?drop_pending_updates=false`,
          {},
          4000
        );
      } catch {}
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 3) {
        updateTelegramPollHealth({
          lastError: "Bot bir vaqtda 2 ta joyda (masalan, PC va telefon) ulangan (409)",
        });
      }
    } else if (!res.ok) {
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 2) {
        updateTelegramPollHealth({ lastError: `Telegram API HTTP ${res.status}` });
      }
    } else {
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.result)) {
        consecutivePollErrors += 1;
        if (consecutivePollErrors >= 2) {
          updateTelegramPollHealth({ lastError: data.description || "Noto'g'ri API javob" });
        }
      } else {
        consecutivePollErrors = 0;
        updateTelegramPollHealth({ lastOkAt: new Date().toISOString(), lastError: null });
        liveUpdates = data.result as TgUpdateItem[];
      }
    }

    const seenIds = new Set<number>();
    const updates: TgUpdateItem[] = [];
    for (const u of [...bufferedDeferredUpdates, ...liveUpdates]) {
      if (u && typeof u.update_id === "number" && !seenIds.has(u.update_id)) {
        seenIds.add(u.update_id);
        updates.push(u);
      }
    }
    bufferedDeferredUpdates = [];
    if (updates.length === 0) {
      return { processed: 0, boundCustomerIds: [] };
    }

    let maxUpdateId = lastUpdateId;

    for (const update of updates) {
      if (update.update_id > maxUpdateId) {
        maxUpdateId = update.update_id;
      }

      if (update.callback_query) {
        const cb = update.callback_query;
        const cbChatId = cb.message?.chat?.id ?? cb.from.id;
        const cbData = cb.data || "";
        const cbUsername = cb.from.username || "";
        const cbSenderName = cb.from.first_name || "Mijoz";
        try {
          await fetchWithTimeout(
            `https://api.telegram.org/bot${settings.botToken.trim()}/answerCallbackQuery`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ callback_query_id: cb.id }),
            },
            4000
          );
        } catch {}

        if (cbData.startsWith("ord_")) {
          if (!getFeatureFlags().telegramCustomerOrdering) {
            await sendTelegramDirectMessage(
              settings.botToken,
              cbChatId,
              "🛒 Telegram orqali buyurtma berish hozircha Sozlamalar bo'limidan o'chirilgan."
            );
            setLastUpdateId(update.update_id);
            continue;
          }
        }
        if (cbData.startsWith("ord_p:")) {
          const pidPrefix = cbData.slice("ord_p:".length).trim();
          const catalog = await getPOSCatalog();
          const prod = catalog.find((p) => p.product_id === pidPrefix || p.product_id.startsWith(pidPrefix));
          if (prod) {
            const drafts = loadOrderDrafts();
            const key = String(cbChatId);
            const draft: TgOrderDraft = drafts[key] ?? { items: [], updatedAt: Date.now() };
            draft.awaitingProductId = prod.product_id;
            draft.updatedAt = Date.now();
            drafts[key] = draft;
            saveOrderDrafts(drafts);
            const shortId = prod.product_id.slice(0, 24);
            const prodUnit = prod.unit || "dona";
            const kgRow =
              prodUnit !== "kg"
                ? [
                    [
                      { text: "0.5 kg", callback_data: `ord_qk:${shortId}:0.5` },
                      { text: "1 kg", callback_data: `ord_qk:${shortId}:1` },
                      { text: "2 kg", callback_data: `ord_qk:${shortId}:2` },
                      { text: "5 kg", callback_data: `ord_qk:${shortId}:5` },
                    ],
                  ]
                : [];
            const qtyMarkup = {
              inline_keyboard: [
                [
                  { text: "1", callback_data: `ord_q:${shortId}:1` },
                  { text: "2", callback_data: `ord_q:${shortId}:2` },
                  { text: "3", callback_data: `ord_q:${shortId}:3` },
                  { text: "4", callback_data: `ord_q:${shortId}:4` },
                  { text: "5", callback_data: `ord_q:${shortId}:5` },
                ],
                [
                  { text: "10", callback_data: `ord_q:${shortId}:10` },
                  { text: "20", callback_data: `ord_q:${shortId}:20` },
                  { text: "50", callback_data: `ord_q:${shortId}:50` },
                  { text: "100", callback_data: `ord_q:${shortId}:100` },
                ],
                ...kgRow,
              ],
            };
            const kgHint =
              prod.kg_sell_price && prod.kg_sell_price > 0
                ? `\n⚖️ Kg narxi: ${fmtMoney(prod.kg_sell_price)}`
                : "";
            const captionText = `📦 Tanlandi: ${prod.name}\n💰 Narx (${prodUnit}): ${fmtMoney(prod.sell_price)}${kgHint}\n\nNechta (${prodUnit}) kerak? Tugmani bosing yoki istalgan sonni (masalan: 15 yoki "2.5 kg") yozing:`;
            let sentWithPhoto = false;
            if (prod.image_url && prod.image_url.startsWith("data:image/")) {
              sentWithPhoto = await sendTelegramProductPhoto(
                settings.botToken,
                cbChatId,
                prod.image_url,
                captionText,
                qtyMarkup
              );
            }
            if (!sentWithPhoto) {
              await sendTelegramDirectMessage(
                settings.botToken,
                cbChatId,
                captionText,
                { replyMarkup: qtyMarkup }
              );
            }
          }
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_page:")) {
          const pg = Number(cbData.slice("ord_page:".length) || 0);
          await sendTelegramOrderCatalog(settings.botToken, cbChatId, Number.isFinite(pg) ? pg : 0);
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_q:")) {
          const parts = cbData.split(":");
          const pidPrefix = parts[1] || "";
          const qty = Number(parts[2] || 0);
          await addProductToTelegramDraft(settings.botToken, cbChatId, pidPrefix, qty);
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_qk:")) {
          const parts = cbData.split(":");
          const pidPrefix = parts[1] || "";
          const qty = Number(parts[2] || 0);
          await addProductToTelegramDraft(settings.botToken, cbChatId, pidPrefix, qty, "kg");
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData === "ord_repeat") {
          const link = await resolveCustomerByTelegramChatId(cbChatId);
          if (!link || link.linkStatus !== "linked" || !link.customerId) {
            await sendTelegramDirectMessage(settings.botToken, cbChatId, "Buyurtma berish uchun avval hisobingizni do'konga ulang.");
          } else {
            const lastSale = await getCustomerLastSale(link.customerId).catch(() => null);
            const catalog = await getPOSCatalog();
            const catById = new Map(catalog.map((p) => [p.product_id, p]));
            const items: LocalTelegramOrderItem[] = [];
            if (lastSale?.items?.length) {
              for (const it of lastSale.items) {
                const cat = catById.get(it.product_id);
                const u = it.unit || cat?.unit || "dona";
                const p = u === "kg" && cat?.kg_sell_price ? cat.kg_sell_price : cat?.sell_price ?? it.sell_price;
                items.push({
                  product_id: it.product_id,
                  product_name: cat?.name ?? it.product_name,
                  unit: u,
                  quantity: it.quantity,
                  sell_price: p,
                  total_price: Math.round(it.quantity * p),
                });
              }
            }
            if (items.length === 0) {
              await sendTelegramDirectMessage(settings.botToken, cbChatId, "Oldingi xaridlar topilmadi. Vitrinadan tanlang 👇");
              await sendTelegramOrderCatalog(settings.botToken, cbChatId);
            } else {
              const drafts = loadOrderDrafts();
              const nextDraft: TgOrderDraft = { items, updatedAt: Date.now() };
              drafts[String(cbChatId)] = nextDraft;
              saveOrderDrafts(drafts);
              await sendDraftCartSummary(settings.botToken, cbChatId, nextDraft);
            }
          }
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData === "ord_more") {
          await sendTelegramOrderCatalog(settings.botToken, cbChatId);
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData === "ord_clr") {
          const drafts = loadOrderDrafts();
          delete drafts[String(cbChatId)];
          saveOrderDrafts(drafts);
          await sendTelegramDirectMessage(settings.botToken, cbChatId, "🗑 Buyurtma savati tozalandi.", {
            replyMarkup: getCustomerBotKeyboard(),
          });
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData === "ord_ok") {
          const drafts = loadOrderDrafts();
          const draft = drafts[String(cbChatId)];
          if (!draft || draft.items.length === 0) {
            await sendTelegramDirectMessage(settings.botToken, cbChatId, "Buyurtma savati bo'sh. Mahsulot tanlang.");
          } else {
            await sendDeliveryDayPrompt(settings.botToken, cbChatId);
          }
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_day:")) {
          const val = cbData.slice("ord_day:".length).trim();
          const drafts = loadOrderDrafts();
          const draft = drafts[String(cbChatId)];
          if (!draft || draft.items.length === 0) {
            await sendTelegramDirectMessage(settings.botToken, cbChatId, "Buyurtma savati bo'sh. Mahsulot tanlang.");
          } else if (val === "custom") {
            draft.awaitingCustomDate = true;
            draft.updatedAt = Date.now();
            drafts[String(cbChatId)] = draft;
            saveOrderDrafts(drafts);
            await sendTelegramDirectMessage(
              settings.botToken,
              cbChatId,
              `🗓 Kerakli sanani yozib yuboring (masalan: "31.12" yoki "+3 kun"):`
            );
          } else {
            draft.deliveryDate = val;
            draft.awaitingCustomDate = false;
            draft.updatedAt = Date.now();
            drafts[String(cbChatId)] = draft;
            saveOrderDrafts(drafts);
            await sendDeliverySlotPrompt(settings.botToken, cbChatId, val);
          }
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_slot:")) {
          const code = cbData.slice("ord_slot:".length).trim();
          const slotLabel = SLOT_LABELS[code] || "Istalgan vaqt";
          const drafts = loadOrderDrafts();
          const draft = drafts[String(cbChatId)];
          await finalizeTelegramDraftOrder(
            settings.botToken,
            cbChatId,
            cbSenderName,
            draft?.deliveryDate || localDateISO(),
            slotLabel
          );
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData === "ord_now") {
          await finalizeTelegramDraftOrder(
            settings.botToken,
            cbChatId,
            cbSenderName,
            localDateISO(),
            "Tezroq (Bugun)"
          );
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("ord_cancel:")) {
          const orderPrefix = cbData.slice("ord_cancel:".length).trim();
          const cancelled = await cancelCustomerTelegramOrder(cbChatId, orderPrefix || null);
          if (cancelled) {
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("savdopro:telegram-order", { detail: cancelled }));
            }
            notifyBossTelegramEvent("Mijoz buyurtmani bekor qildi!", [
              `👤 Mijoz: ${cancelled.customer_name}`,
              `🔢 Buyurtma: #${cancelled.id.slice(0, 6)}`,
              `💰 Summa: ${fmtMoney(cancelled.total_amount)}`,
            ]);
            await sendTelegramDirectMessage(
              settings.botToken,
              cbChatId,
              `❌ Buyurtma #${cancelled.id.slice(0, 6)} (${fmtMoney(cancelled.total_amount)}) bekor qilindi.`,
              { replyMarkup: getCustomerBotKeyboard() }
            );
          } else {
            await sendTelegramDirectMessage(
              settings.botToken,
              cbChatId,
              "Bu buyurtma allaqachon qabul qilingan yoki bekor qilingan.",
              { replyMarkup: getCustomerBotKeyboard() }
            );
          }
          setLastUpdateId(update.update_id);
          continue;
        }

        if (cbData.startsWith("relink:")) {
          const rawToken = cbData.slice("relink:".length).trim();
          if (rawToken) {
            const bindRes = await verifyAndBindCustomerTelegram(rawToken, cbChatId, cbUsername, {
              forceRelink: true,
            });
            if (bindRes.ok && bindRes.customerId) {
              boundCustomerIds.push(bindRes.customerId);
              const customerName = bindRes.customerName || cbSenderName;
              const welcomeReply = [
                `🔄 Profil muvaffaqiyatli almashtirildi!`,
                `✅ Yangi bog'langan mijoz: ${customerName}`,
                ``,
                `Endi barcha cheklar va balans shu mijoz nomiga keladi.`,
                `Dasturchi: MuzaffarZed`,
              ].join("\n");
              await sendTelegramDirectMessage(settings.botToken, cbChatId, welcomeReply, {
                replyMarkup: getCustomerBotKeyboard(),
              });
              const balMsg = await buildCustomerBalanceMessage(bindRes.customerId, settings.businessName);
              if (balMsg) {
                await sendChunkedTelegramMessage(settings.botToken, cbChatId, balMsg, {
                  replyMarkup: getCustomerBotKeyboard(),
                });
              }
            } else {
              await sendTelegramDirectMessage(
                settings.botToken,
                cbChatId,
                `⚠️ Almashtirib bo'lmadi: ${bindRes.error || "Kod muddati o'tgan. Yangi QR-kod oling."}`
              );
            }
          }
        }
        setLastUpdateId(update.update_id);
        continue;
      }

      const msg = update.message || update.edited_message;
      if (!msg || !msg.text) {
        setLastUpdateId(maxUpdateId);
        continue;
      }

      const chatId = msg.chat.id;
      const text = msg.text.trim();
      const username = msg.from?.username || msg.chat.username || "";
      const senderName = msg.from?.first_name || msg.chat.first_name || "Mijoz";
      processedCount++;

      try {
        // 1-HOLAT: /start link_<RAW_TOKEN> (QR-kod yoki havola orqali mijozni bog'lash)
        if (text.startsWith("/start link_")) {
          const rawToken = text.replace("/start link_", "").trim();
          if (rawToken) {
            const bindRes = await verifyAndBindCustomerTelegram(rawToken, chatId, username);
            if (bindRes.ok && bindRes.customerId) {
              boundCustomerIds.push(bindRes.customerId);

              let customerName = senderName;
              try {
                const localCusts = await listLocalCustomers();
                const custObj = localCusts.find((c) => c.id === bindRes.customerId);
                if (custObj?.name) customerName = custObj.name;
              } catch {}

              const welcomeReply = [
                `✅ Assalomu alaykum, hurmatli ${customerName}!`,
                ``,
                `Sizning Telegram hisobingiz ${settings.businessName || "SavdoPro"} tizimiga muvaffaqiyatli bog'landi! 🎉`,
                ``,
                `Endi har bir xaridingiz (naqd, Click yoki nasiya — barcha tovarlar ro'yxati bilan) va eski qarzdan qilingan to'lovlar shaxsiy botingizga avtomatik yetkaziladi.`,
                ``,
                `👇 Pastdagi menyu tugmalari orqali butun tarixingizni istalgan payt ko'rishingiz mumkin:`,
                `• 📊 Balans va Qarz`,
                `• 📜 To'liq tarix (xaridlar + to'lovlar)`,
                `• 🧾 Xaridlar tarixi (olgan barcha tovarlar)`,
                `• 💰 To'lovlar tarixi (eski qarzdan berilganlari)`,
                ``,
                `${settings.businessName || "SavdoPro"}`,
                `Dasturchi: MuzaffarZed`,
              ].join("\n");

              await sendTelegramDirectMessage(settings.botToken, chatId, welcomeReply, {
                replyMarkup: getCustomerBotKeyboard(),
              });

              const initialBalanceMsg = await buildCustomerBalanceMessage(
                bindRes.customerId,
                settings.businessName
              );
              if (initialBalanceMsg) {
                await sendChunkedTelegramMessage(settings.botToken, chatId, initialBalanceMsg, {
                  replyMarkup: getCustomerBotKeyboard(),
                });
              }
            } else if (bindRes.alreadyLinkedTo && bindRes.targetCustomer) {
              const prev = bindRes.alreadyLinkedTo;
              const nextC = bindRes.targetCustomer;
              const conflictReply = [
                `⚠️ Sizning Telegram hisobingiz avval boshqa mijozga bog'langan:`,
                ``,
                `👤 Avvalgi mijoz: ${prev.name}${prev.phone ? ` (${prev.phone})` : ""}`,
                `➡️ Yangi mijoz: ${nextC.name}${nextC.phone ? ` (${nextC.phone})` : ""}`,
                ``,
                `Agar eski mijozdan uzib, "${nextC.name}" profiliga o'tkazmoqchi bo'lsangiz — pastdagi tugmani bosing 👇`,
                ``,
                `Dasturchi: MuzaffarZed`,
              ].join("\n");

              await sendTelegramDirectMessage(settings.botToken, chatId, conflictReply, {
                replyMarkup: {
                  inline_keyboard: [
                    [
                      {
                        text: `🔄 Eskisidan uzib, "${nextC.name}" ga ulash`,
                        callback_data: `relink:${rawToken}`,
                      },
                    ],
                  ],
                },
              });
            } else {
              const failReply = [
                `⚠️ Bog'lanish amalga oshmadi:`,
                bindRes.error || "Ulanish kodi muddati o'tgan yoki topilmadi.",
                ``,
                `Iltimos, do'kon kassiridan yangi QR-kod yoki havola so'rang.`,
                ``,
                `Dasturchi: MuzaffarZed`,
              ].join("\n");

              await sendTelegramDirectMessage(settings.botToken, chatId, failReply);
            }
          }
        }

        // Buyruq va tugma matnlarini normallashtirish (emoji va apostrof farqlariga chidamli)
        else {
          const norm = normalizeBotCommandText(text);
          const link = await resolveCustomerByTelegramChatId(chatId);

          const isStartOrHelp =
            norm === "/start" ||
            norm === "/help" ||
            norm === "/yordam" ||
            norm === "/kim" ||
            norm.startsWith("/start ");
          const isBalanceCmd =
            norm === "/balans" ||
            norm === "/qarz" ||
            norm === "/hisob" ||
            norm.includes("balans") ||
            norm === "qarz";
          const isSalesCmd =
            norm === "/xaridlar" ||
            norm === "/sotuvlar" ||
            norm.includes("xaridlar") ||
            norm.includes("sotuvlar");
          const isPaymentsCmd =
            norm === "/tolovlar" ||
            norm.includes("to'lovlar") ||
            norm.includes("tolovlar");
          const isFullHistoryCmd =
            norm === "/tarix" ||
            norm === "/hisobot" ||
            norm === "/all" ||
            norm.includes("to'liq tarix") ||
            norm.includes("toliq tarix") ||
            norm === "tarix";

          const sendUnlinkedNotice = async () => {
            const notLinkedReply = [
              `Assalomu alaykum!`,
              `Sizning Telegram hisobingiz hali ${settings.businessName || "SavdoPro"} do'kon tizimiga ulanmagan.`,
              ``,
              `Hisobingizni ulash uchun do'kon kassasida ko'rsatilgan QR-kodni skanerlang yoki sotuvchidan maxsus havola oling.`,
              ``,
              `Dasturchi: MuzaffarZed`,
            ].join("\n");
            await sendTelegramDirectMessage(settings.botToken, chatId, notLinkedReply);
          };

          const isBossCmd = norm === "/boshliq" || norm === "/hisobot_admin" || norm === "/boss";
          const isMyOrdersCmd =
            norm === "/buyurtmalarim" ||
            norm === "/zakazlarim" ||
            norm.includes("mening buyurtmalarim");
          const isOrderCmd =
            !isMyOrdersCmd && (norm === "/buyurtma" || norm.includes("buyurtma berish"));

          const draftsMap = loadOrderDrafts();
          const pendingDraft = draftsMap[String(chatId)];
          if (pendingDraft?.awaitingCustomDate) {
            const parsedDate = parseDeliveryDateInput(text);
            if (parsedDate) {
              pendingDraft.deliveryDate = parsedDate;
              pendingDraft.awaitingCustomDate = false;
              pendingDraft.updatedAt = Date.now();
              draftsMap[String(chatId)] = pendingDraft;
              saveOrderDrafts(draftsMap);
              await sendDeliverySlotPrompt(settings.botToken, chatId, parsedDate);
              setLastUpdateId(update.update_id);
              continue;
            }
          }

          const qtyUnitMatch = text.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(kg|kilo|dona|pachka|blok|qop|litr)?$/i);
          const numericQty = qtyUnitMatch ? Number(qtyUnitMatch[1].replace(",", ".")) : NaN;
          const rawUnitInput = qtyUnitMatch?.[2]?.toLowerCase() || "";
          const typedUnit = rawUnitInput === "kilo" || rawUnitInput === "kg" ? "kg" : rawUnitInput || null;
          if (
            pendingDraft?.awaitingProductId &&
            Number.isFinite(numericQty) &&
            numericQty > 0 &&
            numericQty < 100000
          ) {
            await addProductToTelegramDraft(
              settings.botToken,
              chatId,
              pendingDraft.awaitingProductId,
              numericQty,
              typedUnit
            );
            setLastUpdateId(update.update_id);
            continue;
          }

          if (isMyOrdersCmd) {
            if (!link || link.linkStatus !== "linked" || !link.customerId) {
              await sendUnlinkedNotice();
            } else {
              await sendCustomerActiveOrdersList(settings.botToken, chatId, link.customerId);
            }
            setLastUpdateId(update.update_id);
            continue;
          }

          if (isBossCmd) {
            if (!getFeatureFlags().bossTelegramReports) {
              await sendTelegramDirectMessage(
                settings.botToken,
                chatId,
                "⛔ Boshliq Telegram hisobotlari ilova Sozlamalar bo'limidan o'chirilgan."
              );
              setLastUpdateId(update.update_id);
              continue;
            }
            const allowedBossIds = parseBossChatIds(settings.bossChatIds);
            if (allowedBossIds.length === 0) {
              await sendTelegramDirectMessage(
                settings.botToken,
                chatId,
                `🔐 Sizning Telegram Chat ID ingiz: ${chatId}\n\nBoshliq hisobotini yoqish uchun ilovada "Boshliq nazorati -> Telegram Nazorat" bo'limiga shu raqamni kiriting.`
              );
            } else if (!allowedBossIds.includes(chatId)) {
              await sendTelegramDirectMessage(
                settings.botToken,
                chatId,
                `⛔ Ushbu buyruq faqat Boshliq Telegram ID si uchun ochiq (Sizning ID: ${chatId}).`
              );
            } else {
              const reportText = await buildBossDailySummaryText();
              await sendChunkedTelegramMessage(settings.botToken, chatId, reportText);
            }
          } else if (isOrderCmd) {
            if (!getFeatureFlags().telegramCustomerOrdering) {
              await sendTelegramDirectMessage(
                settings.botToken,
                chatId,
                "🛒 Telegram orqali buyurtma berish hozircha do'kon Sozlamalaridan o'chirilgan.",
                { replyMarkup: getCustomerBotKeyboard() }
              );
            } else if (!link || link.linkStatus !== "linked" || !link.customerId) {
              await sendUnlinkedNotice();
            } else {
              await sendTelegramOrderCatalog(settings.botToken, chatId);
            }
          } else if (isStartOrHelp) {
            if (link && link.linkStatus === "linked" && link.customerId) {
              let boundName = senderName;
              let boundPhone = "";
              try {
                const localCusts = await listLocalCustomers();
                const found = localCusts.find((c) => c.id === link.customerId);
                if (found?.name) boundName = found.name;
                if (found?.phone) boundPhone = found.phone;
              } catch {}
              const welcomeText = [
                `👋 Assalomu alaykum, ${boundName}!`,
                ``,
                `👤 Bog'langan do'kon profili: ${boundName}${boundPhone ? ` (${boundPhone})` : ""}`,
                `🏪 Do'kon: ${settings.businessName || "SavdoPro"}`,
                ``,
                `✅ Sizning hisobingiz ulangan. Pastdagi tugmalardan yoki buyruqlardan foydalaning:`,
                `/balans — Joriy qarzingiz va umumiy hisob`,
                `/tarix — Butun xarid va to'lovlar tarixi`,
                `/xaridlar — Olgan barcha mahsulotlaringiz (naqd va nasiya)`,
                `/tolovlar — Eski qarzdan qilingan to'lovlar`,
                ``,
                `Dasturchi: MuzaffarZed`,
              ].join("\n");
              await sendTelegramDirectMessage(settings.botToken, chatId, welcomeText, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            } else {
              await sendUnlinkedNotice();
            }
          } else if (isFullHistoryCmd || isBalanceCmd || isSalesCmd || isPaymentsCmd) {
            if (!link || link.linkStatus !== "linked" || !link.customerId) {
              await sendUnlinkedNotice();
            } else if (isFullHistoryCmd) {
              const msgBody =
                (await buildCustomerFullHistoryText(link.customerId, settings.businessName)) ||
                `Tarix ma'lumotlari topilmadi.`;
              await sendChunkedTelegramMessage(settings.botToken, chatId, msgBody, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            } else if (isBalanceCmd) {
              const msgBody =
                (await buildCustomerBalanceMessage(link.customerId, settings.businessName)) ||
                `Ma'lumot topilmadi.`;
              await sendChunkedTelegramMessage(settings.botToken, chatId, msgBody, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            } else if (isSalesCmd) {
              const msgBody =
                (await buildCustomerSalesText(link.customerId, settings.businessName)) ||
                `Xaridlar tarixi topilmadi.`;
              await sendChunkedTelegramMessage(settings.botToken, chatId, msgBody, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            } else if (isPaymentsCmd) {
              const msgBody =
                (await buildCustomerPaymentsText(link.customerId, settings.businessName)) ||
                `To'lovlar tarixi topilmadi.`;
              await sendChunkedTelegramMessage(settings.botToken, chatId, msgBody, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            }
          } else if (parseBossChatIds(settings.bossChatIds).includes(chatId) && getFeatureFlags().bossTelegramReports) {
            // Boshliq uchun bevosita Telegram ichida jonli AI tahlil savol-javobi
            try {
              const [allProds, allCusts, allSales, allPays, allExps, allRets, allTgs] = await Promise.all([
                listLocalProducts(),
                listLocalCustomers(),
                listLocalSales({ fromTs: Date.now() - 30 * 86_400_000, includeRolledBack: true }),
                listLocalPayments(),
                listLocalExpenses(),
                listLocalReturns(),
                listLocalTelegramOrders(),
              ]);
              const insights = analyzeLocalBusinessOffline({
                products: allProds,
                customers: allCusts,
                sales: allSales,
                payments: allPays,
                expenses: allExps,
                returns: allRets,
                telegramOrders: allTgs,
              });
              const bossAiReply = answerOfflineAiQuestion(text, insights, allCusts, {
                products: allProds,
                sales: allSales,
                payments: allPays,
              });
              await sendChunkedTelegramMessage(settings.botToken, chatId, bossAiReply);
            } catch {
              const fallbackText = await buildBossDailySummaryText();
              await sendChunkedTelegramMessage(settings.botToken, chatId, fallbackText);
            }
          } else if (link && link.linkStatus === "linked" && link.customerId) {
            // Mijoz oddiy matnda zakaz yozsa ("5 pachka 1k paket", "ertaga oxirgidek") -> AI savatga yig'adi
            let handledAiOrder = false;
            if (getFeatureFlags().telegramCustomerOrdering) {
              try {
                const [allCusts, allProds, custCustomPrices, recentCustSales] = await Promise.all([
                  listLocalCustomers(),
                  listLocalProducts(),
                  listCustomerCustomPrices(link.customerId),
                  listLocalSales({ customerId: link.customerId, fromTs: Date.now() - 30 * 86_400_000 }),
                ]);
                const custObj = allCusts.find((c) => c.id === link.customerId);
                if (custObj) {
                  const custPriceMap = new Map<string, number>();
                  for (const cp of custCustomPrices) {
                    const key = cp.unit ? `${cp.customer_id}::${cp.product_id}::${cp.unit}` : `${cp.customer_id}::${cp.product_id}`;
                    custPriceMap.set(key, cp.sell_price);
                  }
                  const parsedCmd = parseUzbekTradeCommand(
                    `${custObj.name} ${text}`,
                    [custObj],
                    allProds,
                    undefined,
                    { customerPriceMap: custPriceMap, recentSales: recentCustSales }
                  );
                  if (parsedCmd.kind === "sale" && parsedCmd.items.length > 0) {
                    const drafts = loadOrderDrafts();
                    const dKey = String(chatId);
                    const draft: TgOrderDraft = drafts[dKey] ?? { items: [], updatedAt: Date.now() };
                    const lowerTxt = text.toLowerCase();
                    if (lowerTxt.includes("ertaga")) draft.deliveryDate = addDaysIso(1);
                    else if (lowerTxt.includes("indinga")) draft.deliveryDate = addDaysIso(2);
                    else if (lowerTxt.includes("bugun")) draft.deliveryDate = addDaysIso(0);
                    for (const it of parsedCmd.items) {
                      const u = it.unit || it.product.unit || "dona";
                      const pIdx = draft.items.findIndex((x) => x.product_id === it.product.id && (x.unit || "dona") === u);
                      if (pIdx >= 0) {
                        const nq = Math.round((draft.items[pIdx].quantity + it.quantity) * 1000) / 1000;
                        draft.items[pIdx] = {
                          ...draft.items[pIdx],
                          quantity: nq,
                          sell_price: it.unitPrice,
                          total_price: Math.round(nq * it.unitPrice),
                        };
                      } else {
                        draft.items.push({
                          product_id: it.product.id,
                          product_name: it.product.name,
                          unit: u,
                          quantity: it.quantity,
                          sell_price: it.unitPrice,
                          total_price: Math.round(it.quantity * it.unitPrice),
                        });
                      }
                    }
                    draft.awaitingProductId = null;
                    draft.awaitingCustomDate = false;
                    draft.updatedAt = Date.now();
                    drafts[dKey] = draft;
                    saveOrderDrafts(drafts);
                    await sendDraftCartSummary(settings.botToken, chatId, draft);
                    handledAiOrder = true;
                  }
                }
              } catch {}
            }
            if (!handledAiOrder) {
              const guideMsg = [
                `Buyruq tushunilmadi. Matnda "5 pachka 1k paket" deb yozishingiz yoki pastdagi tugmalardan tanlashingiz mumkin 👇`,
                `• 🛒 Buyurtma berish`,
                `• 📋 Mening buyurtmalarim`,
                `• 📊 Balans va Qarz`,
                `• 📜 To'liq tarix`,
              ].join("\n");
              await sendTelegramDirectMessage(settings.botToken, chatId, guideMsg, {
                replyMarkup: getCustomerBotKeyboard(),
              });
            }
          } else {
            await sendUnlinkedNotice();
          }
        }

        updateTelegramPollHealth({
          lastReplyAt: new Date().toISOString(),
          lastProcessedCount: processedCount,
        });
        setLastUpdateId(update.update_id);
      } catch (updErr) {
        updateTelegramPollHealth({
          lastError: updErr instanceof Error ? updErr.message : String(updErr),
        });
      }
    }

    if (maxUpdateId > lastUpdateId) {
      setLastUpdateId(maxUpdateId);
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      rawMsg.toLowerCase().includes("abort");
    const hidden = typeof document !== "undefined" && document.visibilityState !== "visible";
    if (isAbort && (intentionalPollAbort || hidden)) {
      return { processed: processedCount, boundCustomerIds };
    }
    consecutivePollErrors += 1;
    if (consecutivePollErrors >= 2) {
      const friendly =
        rawMsg.toLowerCase().includes("failed to fetch") ||
        rawMsg.toLowerCase().includes("load failed") ||
        rawMsg.toLowerCase().includes("networkerror") ||
        isAbort
          ? "Telegram bilan aloqa vaqtincha sekin/uzildi (internetni tekshiring)"
          : rawMsg;
      updateTelegramPollHealth({ lastError: friendly });
    }
  } finally {
    intentionalPollAbort = false;
    isPollingActive = false;
    pollingStartedAt = 0;
  }

  return { processed: processedCount, boundCustomerIds };
}

/**
 * Yagona (Singleton) avtomatik fon pollingi + foreground uyg'onish dvigateli
 */
export function startTelegramBotAutoPolling(intervalMs: number = 200): () => void {
  activePollerConsumers += 1;

  if (!singletonStopFn && typeof window !== "undefined") {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const runLoop = async (delayNext = intervalMs) => {
      if (stopped) return;
      const isVisible =
        typeof document === "undefined" || document.visibilityState === "visible";

      const bridge = getNativeBridge();
      const nativeBgActive = Boolean(
        !isVisible &&
          isAndroidNativeApp() &&
          bridge?.isTelegramBgPollingActive?.()
      );

      const settings = loadTelegramSettings();
      const hasToken = Boolean(settings.botToken);
      const isCloud = Boolean(settings.cloudWebhookEnabled);

      if (hasToken && !nativeBgActive) {
        try {
          await pollTelegramBotUpdates({ longPoll: isVisible && !isCloud });
        } catch {}
      }

      if (!stopped) {
        try {
          const s = loadTelegramSettings();
          const todayIso = localDateISO();
          const nowHour = new Date().getHours();
          const targetHour = Number(s.bossEveningHour ?? 21);
          if (
            getFeatureFlags().bossTelegramReports &&
            s.bossAutoEveningReport &&
            s.botToken &&
            parseBossChatIds(s.bossChatIds).length > 0 &&
            nowHour >= targetHour &&
            localStorage.getItem(TG_BOSS_DAILY_SENT_KEY) !== todayIso &&
            (typeof navigator === "undefined" || navigator.onLine)
          ) {
            localStorage.setItem(TG_BOSS_DAILY_SENT_KEY, todayIso);
            void sendBossTelegramSummary(undefined, todayIso);
          }
        } catch {}

        const stillVisible =
          typeof document === "undefined" || document.visibilityState === "visible";
        const nextDelay = isCloud
          ? 8000
          : !stillVisible && isAndroidNativeApp() && bridge?.isTelegramBgPollingActive?.()
            ? 4500
            : consecutivePollErrors > 0
              ? Math.min(5000, 1000 * consecutivePollErrors)
              : stillVisible
                ? Math.max(250, delayNext)
                : 4000;
        timer = setTimeout(() => void runLoop(intervalMs), nextDelay);
      }
    };

    const triggerImmediate = () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      void runLoop(intervalMs);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerImmediate();
      } else if (isAndroidNativeApp() && getNativeBridge()?.isTelegramBgPollingActive) {
        abortActiveTelegramPoll();
      }
    };
    const onFocus = () => triggerImmediate();
    const onOnline = () => {
      consecutivePollErrors = 0;
      triggerImmediate();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    // Barcha ulangan mijozlarning tezkor tarix keshini Native Android fonga uzatib boramiz
    let cacheSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleNativeCacheSync = () => {
      if (stopped) return;
      if (cacheSyncTimer) clearTimeout(cacheSyncTimer);
      cacheSyncTimer = setTimeout(() => {
        void syncTelegramBotCacheToNative();
      }, 600);
    };
    const unsubDbForNative = subscribeLocalDB((store) => {
      if (!store || store === "sales" || store === "payments" || store === "customers" || store === "products") {
        scheduleNativeCacheSync();
      }
    });
    void syncTelegramBotCacheToNative();
    void runLoop(intervalMs);

    singletonStopFn = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (cacheSyncTimer) clearTimeout(cacheSyncTimer);
      unsubDbForNative();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    activePollerConsumers = Math.max(0, activePollerConsumers - 1);
    if (activePollerConsumers === 0 && singletonStopFn) {
      singletonStopFn();
      singletonStopFn = null;
    }
  };
}

let isSyncingNativeCache = false;

/**
 * Android APK fonda (Telegramga chiqilgan paytda) ham mijoz tugmalariga darhol javob bera olishi uchun
 * ulangan mijozlarning tayyor balans/xarid/to'lov/tarix matnlarini Native SharedPreferences ga uzatadi.
 */
export async function syncTelegramBotCacheToNative(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const bridge = getNativeBridge();
  if (!bridge?.syncTelegramBotCache) return false;
  if (isSyncingNativeCache) return false;

  const settings = loadTelegramSettings();
  if (!settings.botToken) return false;

  isSyncingNativeCache = true;
  try {
    const links = loadLocalLinks();
    const linkedEntries = Object.values(links).filter(
      (l) => l.linkStatus === "linked" && !!l.telegramChatId && !!l.customerId
    );

    const customersByChatId: Record<
      string,
      {
        customerId: string;
        customerName: string;
        customerPhone: string;
        balanceMsg: string;
        salesMsg: string;
        paymentsMsg: string;
        historyMsg: string;
        lastOrderItems?: Array<{ product_id: string; product_name: string; unit: string; quantity: number }>;
      }
    > = {};

    const posCatalog = await getPOSCatalog().catch(() => []);
    const catalogForBg = posCatalog.slice(0, 30).map((p) => ({
      id: p.product_id,
      name: p.name,
      price: p.sell_price,
      kg_sell_price: p.kg_sell_price ?? null,
      unit: p.unit || "dona",
      image_url: p.image_url || undefined,
    }));

    if (linkedEntries.length > 0) {
      // Load IndexedDB tables ONCE instead of O(N * 12) scans per customer!
      const [allCustomers, allSales, allPayments] = await Promise.all([
        listLocalCustomers(),
        listLocalSales({ includeRolledBack: false }),
        listLocalPayments(),
      ]);
      const custById = new Map(allCustomers.map((c) => [c.id, c]));
      const salesByCust = new Map<string, LocalSale[]>();
      for (const s of allSales) {
        if (!s.customer_id) continue;
        const arr = salesByCust.get(s.customer_id) ?? [];
        arr.push(s);
        salesByCust.set(s.customer_id, arr);
      }
      const paysByCust = new Map<string, LocalPayment[]>();
      for (const p of allPayments) {
        if (!p.customer_id || p.sale_id) continue;
        const arr = paysByCust.get(p.customer_id) ?? [];
        arr.push(p);
        paysByCust.set(p.customer_id, arr);
      }

      for (const l of linkedEntries) {
        const chatKey = String(l.telegramChatId);
        const cust = custById.get(l.customerId);
        if (!cust) continue;
        try {
          const snap = buildLedgerSnapshotFromData(
            cust,
            salesByCust.get(l.customerId) ?? [],
            paysByCust.get(l.customerId) ?? []
          );
          const [balanceMsg, salesMsg, paymentsMsg, historyMsg] = await Promise.all([
            buildCustomerBalanceMessage(l.customerId, settings.businessName, snap),
            buildCustomerSalesText(l.customerId, settings.businessName, snap),
            buildCustomerPaymentsText(l.customerId, settings.businessName, snap),
            buildCustomerFullHistoryText(l.customerId, settings.businessName, snap),
          ]);
          const custSalesSorted = (salesByCust.get(l.customerId) ?? [])
            .filter((s) => s.status === "completed" && !s.deleted_at && s.items.length > 0)
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          const lastOrderItems = (custSalesSorted[0]?.items ?? []).slice(0, 8).map((it) => ({
            product_id: it.product_id,
            product_name: it.product_name,
            unit: it.unit || "dona",
            quantity: Number(it.quantity || 1),
          }));
          customersByChatId[chatKey] = {
            customerId: l.customerId,
            customerName: cust.name || "Mijoz",
            customerPhone: cust.phone || "",
            balanceMsg: balanceMsg || "Balans ma'lumotlari topilmadi.",
            salesMsg: salesMsg || "Xaridlar tarixi topilmadi.",
            paymentsMsg: paymentsMsg || "To'lovlar tarixi topilmadi.",
            historyMsg: historyMsg || "To'liq tarix topilmadi.",
            lastOrderItems,
          };
        } catch {}
      }
    }

    const bossIds = parseBossChatIds(settings.bossChatIds);
    let bossSummaryText = "";
    let bossAiDigest: Record<string, string> = {};
    if (getFeatureFlags().bossTelegramReports && bossIds.length > 0) {
      bossSummaryText = await buildBossDailySummaryText().catch(() => "");
      try {
        const [allProds, allCusts, allSales, allPays, allExps, allRets, allTgs] = await Promise.all([
          listLocalProducts(),
          listLocalCustomers(),
          listLocalSales({ fromTs: Date.now() - 30 * 86_400_000, includeRolledBack: true }),
          listLocalPayments(),
          listLocalExpenses(),
          listLocalReturns(),
          listLocalTelegramOrders(),
        ]);
        const ins = analyzeLocalBusinessOffline({
          products: allProds,
          customers: allCusts,
          sales: allSales,
          payments: allPays,
          expenses: allExps,
          returns: allRets,
          telegramOrders: allTgs,
        });
        bossAiDigest = {
          kassa: answerOfflineAiQuestion("kassa", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          kecha: answerOfflineAiQuestion("kecha", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          yuk: answerOfflineAiQuestion("ertangi yuk", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          astatka: answerOfflineAiQuestion("tugayotgan astatka", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          marshrut: answerOfflineAiQuestion("marshrut", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          qarz: answerOfflineAiQuestion("qarzdorlar", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          xavf: answerOfflineAiQuestion("xavf", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          kirish: answerOfflineAiQuestion("kirish", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          zakaz: answerOfflineAiQuestion("telegram zakaz", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
          sovib: answerOfflineAiQuestion("sovib", ins, allCusts, { products: allProds, sales: allSales, payments: allPays }),
        };
      } catch {}
    }

    const payload = JSON.stringify({
      botToken: settings.botToken.trim(),
      businessName: settings.businessName || "SavdoPro",
      lastUpdateId: getLastUpdateId(),
      cloudWebhookEnabled: Boolean(settings.cloudWebhookEnabled),
      telegramCustomerOrdering: getFeatureFlags().telegramCustomerOrdering,
      bossChatIds: settings.bossChatIds || "",
      bossSummaryText,
      bossAiDigest,
      catalog: catalogForBg,
      customersByChatId,
    });

    if (settings.cloudWebhookEnabled) {
      void syncTelegramBotStateToCloud();
    }

    return Boolean(bridge.syncTelegramBotCache(payload));
  } catch {
    return false;
  } finally {
    isSyncingNativeCache = false;
  }
}

function getSupabaseFunctionsBaseUrl(): string {
  const base =
    (typeof import.meta !== "undefined" &&
      (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SUPABASE_URL) ||
    "https://sfxmpcdoqhqewjxprjxb.supabase.co";
  return `${base.replace(/\/$/, "")}/functions/v1`;
}

export async function getCloudWebhookUrl(): Promise<string> {
  const cfg = await getSyncNetworkConfig();
  const netCode = cfg.networkCode || "savdopro-2026";
  return `${getSupabaseFunctionsBaseUrl()}/telegram-bot?network=${encodeURIComponent(netCode)}`;
}

export async function pullCloudTelegramLinks(): Promise<string[]> {
  try {
    const cfg = await getSyncNetworkConfig();
    const { data, error } = await supabase.rpc("sp_tg_pull_links" as never, {
      p_network_code: cfg.networkCode || "savdopro-2026",
    } as never);
    if (error || !Array.isArray(data)) return [];
    const local = loadLocalLinks();
    const newlyBound: string[] = [];
    for (const row of data as Array<{
      customerId: string;
      telegramChatId: number;
      telegramUsername?: string | null;
      linkStatus: LinkStatus;
      linkedAt?: string | null;
      updatedAt?: string | null;
    }>) {
      if (!row?.customerId || !row?.telegramChatId) continue;
      const prev = local[row.customerId];
      if (!prev || prev.linkStatus !== "linked" || Number(prev.telegramChatId) !== Number(row.telegramChatId)) {
        newlyBound.push(row.customerId);
      }
      local[row.customerId] = {
        customerId: row.customerId,
        telegramChatId: Number(row.telegramChatId),
        telegramUsername: row.telegramUsername ?? prev?.telegramUsername ?? null,
        linkStatus: "linked",
        linkedAt: row.linkedAt ?? prev?.linkedAt ?? new Date().toISOString(),
        updatedAt: row.updatedAt ?? new Date().toISOString(),
      };
    }
    if (newlyBound.length > 0) {
      saveLocalLinks(local);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("savdopro_telegram_link_success", { detail: { customerIds: newlyBound } }));
      }
    }
    return newlyBound;
  } catch {
    return [];
  }
}

export async function syncTelegramBotStateToCloud(): Promise<{ ok: boolean; synced?: number; error?: string }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) return { ok: false, error: "Bot tokeni yo'q" };
  try {
    const cfg = await getSyncNetworkConfig();
    const secret = settings.cloudWebhookSecret || `sp_${generateRandomToken().slice(0, 20)}`;
    if (!settings.cloudWebhookSecret) {
      const next = { ...settings, cloudWebhookSecret: secret };
      localStorage.setItem(TG_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    }

    const links = loadLocalLinks();
    const linked = Object.values(links).filter((l) => l.linkStatus === "linked" && l.telegramChatId && l.customerId);
    const [localCusts, allSales, allPays] = await Promise.all([
      listLocalCustomers(),
      listLocalSales({ includeRolledBack: false }),
      listLocalPayments(),
    ]);
    const custMap = new Map(localCusts.map((c) => [c.id, c]));
    const salesByCust = new Map<string, LocalSale[]>();
    for (const s of allSales) {
      if (!s.customer_id) continue;
      const arr = salesByCust.get(s.customer_id) ?? [];
      arr.push(s);
      salesByCust.set(s.customer_id, arr);
    }
    const paysByCust = new Map<string, LocalPayment[]>();
    for (const p of allPays) {
      if (!p.customer_id || p.sale_id || p.deleted_at) continue;
      const arr = paysByCust.get(p.customer_id) ?? [];
      arr.push(p);
      paysByCust.set(p.customer_id, arr);
    }

    const customersPayload = await Promise.all(
      linked.map(async (l) => {
        const cust = custMap.get(l.customerId);
        const snap = cust
          ? buildLedgerSnapshotFromData(cust, salesByCust.get(l.customerId) ?? [], paysByCust.get(l.customerId) ?? [])
          : undefined;
        const [balanceMsg, salesMsg, paymentsMsg, historyMsg] = await Promise.all([
          buildCustomerBalanceMessage(l.customerId, settings.businessName, snap),
          buildCustomerSalesText(l.customerId, settings.businessName, snap),
          buildCustomerPaymentsText(l.customerId, settings.businessName, snap),
          buildCustomerFullHistoryText(l.customerId, settings.businessName, snap),
        ]);
        return {
          customerId: l.customerId,
          customerName: cust?.name || null,
          telegramChatId: l.telegramChatId,
          telegramUsername: l.telegramUsername || null,
          linkStatus: l.linkStatus,
          linkedAt: l.linkedAt || null,
          balanceMsg,
          salesMsg,
          paymentsMsg,
          historyMsg,
        };
      })
    );

    const { data, error } = await supabase.rpc("sp_tg_sync_state" as never, {
      p_network_code: cfg.networkCode || "savdopro-2026",
      p_bot_token: settings.botToken.trim(),
      p_bot_username: settings.botUsername || "SavdoProBot",
      p_business_name: settings.businessName || "SavdoPro",
      p_webhook_secret: secret,
      p_webhook_enabled: Boolean(settings.cloudWebhookEnabled),
      p_customers: customersPayload,
    } as never);

    if (error) return { ok: false, error: error.message };
    const res = data as { ok?: boolean; synced?: number; error?: string } | null;
    if (!res?.ok) return { ok: false, error: res?.error || "Supabase RPC xatosi" };
    return { ok: true, synced: res.synced ?? customersPayload.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function activateCloudTelegramWebhook(): Promise<{ ok: boolean; error?: string; needsDeploy?: boolean }> {
  const settings = loadTelegramSettings();
  if (!settings.botToken) return { ok: false, error: "Avval Telegram Bot tokenini kiriting" };

  const webhookUrl = await getCloudWebhookUrl();

  // 1. Supabase Edge Function joylashtirilganini tekshiramiz (404 bo'lsa webhookni buzmaymiz!)
  try {
    const pingRes = await fetchWithTimeout(webhookUrl, { method: "OPTIONS" }, 5000);
    if (pingRes.status === 404) {
      return {
        ok: false,
        needsDeploy: true,
        error: "Supabase Edge Function (telegram-bot) hali joylashtirilmagan (404).",
      };
    }
  } catch {
    return { ok: false, error: "Supabase bulut serveriga ulanib bo'lmadi." };
  }

  // 2. SQL RPC va keshni bulutga yuklaymiz
  const secret = settings.cloudWebhookSecret || `sp_${generateRandomToken().slice(0, 20)}`;
  saveTelegramSettings({ cloudWebhookSecret: secret, cloudWebhookEnabled: true });

  const syncRes = await syncTelegramBotStateToCloud();
  if (!syncRes.ok) {
    saveTelegramSettings({ cloudWebhookEnabled: false });
    return {
      ok: false,
      needsDeploy: true,
      error: `Supabase SQL jadvali hali yaratilmagan: ${syncRes.error}`,
    };
  }

  // 3. Telegram API da setWebhook o'rnatamiz
  try {
    const tgRes = await fetchWithTimeout(
      `https://api.telegram.org/bot${settings.botToken.trim()}/setWebhook`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: secret,
          drop_pending_updates: false,
        }),
      },
      8000
    );
    const tgData = (await tgRes.json()) as { ok?: boolean; description?: string };
    if (!tgRes.ok || !tgData.ok) {
      saveTelegramSettings({ cloudWebhookEnabled: false });
      return { ok: false, error: tgData.description || "setWebhook xatoligi" };
    }
  } catch (err) {
    saveTelegramSettings({ cloudWebhookEnabled: false });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  void syncTelegramBotCacheToNative();
  return { ok: true };
}

export async function disableCloudTelegramWebhook(): Promise<{ ok: boolean; error?: string }> {
  const settings = loadTelegramSettings();
  saveTelegramSettings({ cloudWebhookEnabled: false });
  if (settings.botToken) {
    try {
      await fetchWithTimeout(
        `https://api.telegram.org/bot${settings.botToken.trim()}/deleteWebhook?drop_pending_updates=false`,
        {},
        6000
      );
    } catch {}
  }
  void syncTelegramBotCacheToNative();
  return { ok: true };
}
