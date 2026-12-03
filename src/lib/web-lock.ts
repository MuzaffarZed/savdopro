/**
 * SavdoPro — Veb-sayt Do'kon Kirish Gate & Tez PIN-kod Himoyasi
 * - Android APK da kassani to'smaydi (sukut bo'yicha parolsiz, 0.1s da ochiladi)
 * - Ochiq Veb-saytda (muzaffarzed.github.io/savdopro/) Do'kon kodi + Shaxsiy parol
 *   va ixtiyoriy 4–6 xonali tezkor PIN-kod orqali himoya qiladi.
 * Dasturchi: MuzaffarZed
 */
import { isAndroidNativeApp } from "./native-bridge";
import { saveSyncNetworkConfig } from "./local-db";
import { hashStoreSecret, pullCatalogFromNetwork, verifyOrCreateCloudNetwork } from "./network-sync";

const WEB_PIN_CONFIG_KEY = "savdopro_web_pin_cfg_v1";
const WEB_PIN_SESSION_KEY = "savdopro_web_pin_unlocked_v1";
const WEB_STORE_SESSION_KEY = "savdopro_web_store_unlocked_v1";
const WEB_STORE_SAVED_KEY = "savdopro_web_store_remembered_v1";
const SAVED_CHANNELS_KEY = "savdopro_saved_channels_v1";

export interface SavedWalkieChannel {
  code: string;
  title?: string;
  workerName?: string;
  workerRole?: "boss" | "worker";
  passwordHash?: string | null;
  lastUsedAt: string;
}

export function generateEasyChannelCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function buildWalkieInviteUrl(params: {
  code: string;
  password?: string;
  role?: "worker" | "boss";
}): string {
  const cleanCode = params.code.trim().toLowerCase().replace(/\s+/g, "-");
  const base = "https://muzaffarzed.github.io/savdopro/";
  if (!cleanCode) return base;
  if (params.password?.trim()) {
    try {
      const payload = JSON.stringify({
        c: cleanCode,
        p: params.password.trim(),
        r: params.role || "worker",
      });
      const encoded = btoa(unescape(encodeURIComponent(payload)));
      return `${base}#ulash=${encodeURIComponent(encoded)}`;
    } catch {
      // fallback
    }
  }
  return `${base}?store=${encodeURIComponent(cleanCode)}`;
}

export function parseWalkieInviteInput(raw: string): {
  code?: string;
  password?: string;
  role?: "worker" | "boss";
} | null {
  const txt = (raw || "").trim();
  if (!txt) return null;
  try {
    const hashMatch = txt.match(/#ulash=([^&\s]+)/);
    if (hashMatch?.[1]) {
      const jsonStr = decodeURIComponent(escape(atob(decodeURIComponent(hashMatch[1]))));
      const parsed = JSON.parse(jsonStr) as { c?: string; p?: string; r?: "worker" | "boss" };
      if (parsed?.c) {
        return {
          code: String(parsed.c).trim().toLowerCase(),
          password: parsed.p ? String(parsed.p).trim() : undefined,
          role: parsed.r === "boss" ? "boss" : "worker",
        };
      }
    }
    if (txt.includes("store=") || txt.includes("joinCode=") || txt.includes("kanal=")) {
      const fakeUrl = new URL(txt.startsWith("http") ? txt : `https://x.local/?${txt.split("?")[1] || txt}`);
      const c = fakeUrl.searchParams.get("store") || fakeUrl.searchParams.get("kanal") || fakeUrl.searchParams.get("joinCode");
      if (c) {
        return { code: c.trim().toLowerCase() };
      }
    }
    // Quick shorthand: "5024/4455" or "5024 4455" or "5024:4455" (never match http(s):// URLs!)
    if (!/^https?:\/\//i.test(txt)) {
      const pair = txt.match(/^([a-zA-Z0-9_-]{3,32})[\s/:]+([^\s]{4,32})$/);
      if (pair) {
        return { code: pair[1].toLowerCase(), password: pair[2] };
      }
    }
  } catch {
    // ignore malformed invite string
  }
  return null;
}

export function getSavedWalkieChannels(): SavedWalkieChannel[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SAVED_CHANNELS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as SavedWalkieChannel[];
    return Array.isArray(arr) ? arr.filter((c) => c?.code) : [];
  } catch {
    return [];
  }
}

export function saveWalkieChannelPreset(entry: Omit<SavedWalkieChannel, "lastUsedAt">): SavedWalkieChannel[] {
  if (typeof window === "undefined") return [];
  const code = entry.code.trim().toLowerCase().replace(/\s+/g, "-");
  if (!code) return getSavedWalkieChannels();
  const prev = getSavedWalkieChannels();
  const existing = prev.find((c) => c.code === code);
  const merged: SavedWalkieChannel = {
    code,
    title: entry.title || existing?.title,
    workerName: entry.workerName || existing?.workerName,
    workerRole: entry.workerRole || existing?.workerRole,
    passwordHash: entry.passwordHash !== undefined ? entry.passwordHash : existing?.passwordHash ?? null,
    lastUsedAt: new Date().toISOString(),
  };
  const next = [merged, ...prev.filter((c) => c.code !== code)].slice(0, 8);
  try {
    localStorage.setItem(SAVED_CHANNELS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function removeWalkieChannelPreset(code: string): SavedWalkieChannel[] {
  if (typeof window === "undefined") return [];
  const clean = code.trim().toLowerCase();
  const next = getSavedWalkieChannels().filter((c) => c.code !== clean);
  try {
    localStorage.setItem(SAVED_CHANNELS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export interface WebPinConfig {
  enabled: boolean;
  pinHash: string;
  applyOnNativeApk: boolean;
  updatedAt?: string;
}

async function hashPin(pin: string): Promise<string> {
  const salted = `savdopro_pin_${pin.trim()}_2026`;
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(salted));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 0;
  for (let i = 0; i < salted.length; i++) {
    h = (h << 5) - h + salted.charCodeAt(i);
    h |= 0;
  }
  return `fb_${Math.abs(h).toString(16)}`;
}

export function getWebPinConfig(): WebPinConfig {
  if (typeof window === "undefined") {
    return { enabled: false, pinHash: "", applyOnNativeApk: false };
  }
  try {
    const raw = localStorage.getItem(WEB_PIN_CONFIG_KEY);
    if (!raw) return { enabled: false, pinHash: "", applyOnNativeApk: false };
    return {
      enabled: false,
      pinHash: "",
      applyOnNativeApk: false,
      ...(JSON.parse(raw) as Partial<WebPinConfig>),
    };
  } catch {
    return { enabled: false, pinHash: "", applyOnNativeApk: false };
  }
}

export function hasRememberedWebStore(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(localStorage.getItem(WEB_STORE_SAVED_KEY));
}

export function shouldRequireWebPin(): boolean {
  if (typeof window === "undefined") return false;
  const cfg = getWebPinConfig();
  if (isAndroidNativeApp()) {
    if (!cfg.enabled || !cfg.pinHash || !cfg.applyOnNativeApk) return false;
    return sessionStorage.getItem(WEB_PIN_SESSION_KEY) !== "1";
  }
  // Veb-sayt (brauzer):
  // 1) Agar Tez PIN yoqilgan bo'lsa -> PIN so'raydi
  if (cfg.enabled && cfg.pinHash && sessionStorage.getItem(WEB_PIN_SESSION_KEY) !== "1") {
    return true;
  }
  // 2) Agar foydalanuvchi ushbu veb-sessiyada hali do'kon paroli bilan kirmagan bo'lsa
  //    va avval ishonchli brauzer sifatida saqlanmagan bo'lsa -> Do'kon Kirish oynasini ochadi
  const sessionAuthed = sessionStorage.getItem(WEB_STORE_SESSION_KEY) === "1";
  const remembered = localStorage.getItem(WEB_STORE_SAVED_KEY) === "1";
  if (!sessionAuthed && !remembered) {
    return true;
  }
  return false;
}

export async function enableWebPinLock(pin: string, applyOnNativeApk = false): Promise<void> {
  const clean = pin.trim();
  if (!/^\d{4,6}$/.test(clean)) {
    throw new Error("PIN-kod 4 dan 6 tagacha raqamdan iborat bo'lishi kerak");
  }
  const pinHash = await hashPin(clean);
  const cfg: WebPinConfig = {
    enabled: true,
    pinHash,
    applyOnNativeApk,
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(WEB_PIN_CONFIG_KEY, JSON.stringify(cfg));
  sessionStorage.setItem(WEB_PIN_SESSION_KEY, "1");
  sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
  localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
  window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
}

export function disableWebPinLock(): void {
  localStorage.removeItem(WEB_PIN_CONFIG_KEY);
  sessionStorage.removeItem(WEB_PIN_SESSION_KEY);
  window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
}

export async function verifyAndUnlockWebPin(pin: string): Promise<boolean> {
  const cfg = getWebPinConfig();
  if (!cfg.enabled || !cfg.pinHash) return true;
  const candidate = await hashPin(pin.trim());
  if (candidate === cfg.pinHash) {
    sessionStorage.setItem(WEB_PIN_SESSION_KEY, "1");
    sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
    return true;
  }
  return false;
}

export async function signInWebsiteToStore(params: {
  mode: "login" | "create" | "offline_local";
  networkCode?: string;
  password?: string;
  storeTitle?: string;
  profileName?: string;
  role?: "boss" | "worker";
  rememberDevice?: boolean;
}): Promise<{ ok: boolean; needsPasswordSetup?: boolean; message: string }> {
  const rawName = (params.profileName || "").trim();
  if ((params.mode === "create" || params.mode === "login") && rawName.length < 2) {
    return { ok: false, message: "Ismingizni kiriting (masalan: Sarvar yoki Muzaffar)" };
  }
  const cleanName = rawName || "Foydalanuvchi (Veb)";

  if (params.mode === "offline_local") {
    await saveSyncNetworkConfig({
      enabled: false,
      networkCode: "",
      workerName: cleanName,
      workerRole: params.role || "boss",
    });
    sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
    if (params.rememberDevice) localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
    else localStorage.removeItem(WEB_STORE_SAVED_KEY);
    window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
    return { ok: true, message: "Mustaqil mahalliy rejimda ochildi" };
  }

  const code = (params.networkCode || "").trim().toLowerCase().replace(/\s+/g, "-");
  const password = (params.password || "").trim();
  if (code.length < 3) {
    return { ok: false, message: "Do'kon kodi kamida 3 ta belgidan iborat bo'lsin" };
  }
  if (password.length < 4) {
    return { ok: false, message: "Parol kamida 4 ta belgidan iborat bo'lsin" };
  }

  const secretHash = await hashStoreSecret(password);

  if (params.mode === "create") {
    const res = await verifyOrCreateCloudNetwork({
      networkCode: code,
      password,
      mode: "create",
      title: params.storeTitle?.trim() || `${cleanName} kanali`,
      ownerName: cleanName,
    });
    if (!res.ok) {
      return { ok: false, message: res.error || "Yangi kanal yaratib bo'lmadi" };
    }
    const finalCode = res.code || code;
    await saveSyncNetworkConfig({
      enabled: true,
      mode: "supabase",
      networkCode: finalCode,
      channelPasswordHash: secretHash,
      workerName: cleanName,
      workerRole: "boss",
    });
    saveWalkieChannelPreset({
      code: finalCode,
      title: res.title || params.storeTitle?.trim() || finalCode,
      workerName: cleanName,
      workerRole: "boss",
      passwordHash: secretHash,
    });
    sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
    if (params.rememberDevice) localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
    else localStorage.removeItem(WEB_STORE_SAVED_KEY);
    window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
    return { ok: true, message: `Yangi ratsiya kanali (${finalCode}) ochildi!` };
  }

  // mode === "login"
  const check = await verifyOrCreateCloudNetwork({
    networkCode: code,
    password,
    mode: "verify",
    ownerName: cleanName,
  });
  if (check.error) {
    return { ok: false, message: check.error };
  }
  if (!check.exists) {
    return { ok: false, message: `"${code}" kanali topilmadi. Yangi ochish uchun "Yangi Kanal" bo'limiga o'ting.` };
  }
  if (check.hasPassword === false) {
    // Kanalga hali parol qo'yilmagan -> birinchi kirgan boshliq kiritgan parol bilan qulflaymiz!
    const setRes = await verifyOrCreateCloudNetwork({
      networkCode: code,
      password,
      mode: "set_password",
      ownerName: cleanName,
    });
    if (!setRes.ok && !(setRes.error || "").includes("Could not find the function")) {
      return { ok: false, message: setRes.error || "Parol o'rnatib bo'lmadi" };
    }
  } else if (!check.ok) {
    return { ok: false, message: "Kanal paroli noto'g'ri!" };
  }

  const finalCode = check.code || code;
  await saveSyncNetworkConfig({
    enabled: true,
    mode: "supabase",
    networkCode: finalCode,
    channelPasswordHash: secretHash,
    workerName: cleanName,
    workerRole: params.role || "boss",
  });
  saveWalkieChannelPreset({
    code: finalCode,
    title: check.title || finalCode,
    workerName: cleanName,
    workerRole: params.role || "boss",
    passwordHash: secretHash,
  });
  sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
  sessionStorage.setItem(WEB_PIN_SESSION_KEY, "1");
  if (params.rememberDevice) localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
  else localStorage.removeItem(WEB_STORE_SAVED_KEY);

  await pullCatalogFromNetwork({ skipPush: true }).catch(() => null);
  window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
  return { ok: true, message: `"${check.title || finalCode}" kanaliga muvaffaqiyatli kirdingiz!` };
}

export function lockWebPinSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(WEB_PIN_SESSION_KEY);
  const cfg = getWebPinConfig();
  if (!cfg.enabled) {
    sessionStorage.removeItem(WEB_STORE_SESSION_KEY);
    localStorage.removeItem(WEB_STORE_SAVED_KEY);
  }
}

export function signOutWebsiteStore(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(WEB_PIN_SESSION_KEY);
  sessionStorage.removeItem(WEB_STORE_SESSION_KEY);
  localStorage.removeItem(WEB_STORE_SAVED_KEY);
  window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
}
