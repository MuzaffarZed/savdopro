/**
 * SavdoPro — Veb-sayt Do'kon Kirish Gate & Tez PIN-kod Himoyasi
 * - Android APK da kassani to'smaydi (sukut bo'yicha parolsiz, 0.1s da ochiladi)
 * - Ochiq Veb-saytda (muzaffarzed.github.io/savdopro/) Do'kon kodi + Shaxsiy parol
 *   va ixtiyoriy 4–6 xonali tezkor PIN-kod orqali himoya qiladi.
 * Dasturchi: MuzaffarZed
 */
import { isAndroidNativeApp } from "./native-bridge";
import { saveSyncNetworkConfig } from "./local-db";
import { pullCatalogFromNetwork, verifyOrCreateCloudNetwork } from "./network-sync";

const WEB_PIN_CONFIG_KEY = "savdopro_web_pin_cfg_v1";
const WEB_PIN_SESSION_KEY = "savdopro_web_pin_unlocked_v1";
const WEB_STORE_SESSION_KEY = "savdopro_web_store_unlocked_v1";
const WEB_STORE_SAVED_KEY = "savdopro_web_store_remembered_v1";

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
  const cleanName = (params.profileName || "").trim() || "Foydalanuvchi (Veb)";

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

  if (params.mode === "create") {
    const res = await verifyOrCreateCloudNetwork({
      networkCode: code,
      password,
      mode: "create",
      title: params.storeTitle?.trim() || `${cleanName} do'koni`,
      ownerName: cleanName,
    });
    if (!res.ok) {
      return { ok: false, message: res.error || "Yangi do'kon yaratib bo'lmadi" };
    }
    await saveSyncNetworkConfig({
      enabled: true,
      mode: "supabase",
      networkCode: res.code || code,
      workerName: cleanName,
      workerRole: "boss",
    });
    sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
    if (params.rememberDevice) localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
    else localStorage.removeItem(WEB_STORE_SAVED_KEY);
    window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
    return { ok: true, message: `Yangi shaxsiy do'kon (${code}) yaratildi!` };
  }

  // mode === "login"
  const check = await verifyOrCreateCloudNetwork({
    networkCode: code,
    password,
    mode: "verify",
  });
  if (check.error) {
    return { ok: false, message: check.error };
  }
  if (!check.exists) {
    return { ok: false, message: `"${code}" nomli do'kon topilmadi. Agar yangi do'kon ochmoqchi bo'lsangiz "Yangi Do'kon" bo'limiga o'ting.` };
  }
  if (check.hasPassword === false) {
    // Do'konda hali veb-parol qo'yilmagan -> birinchi kirgan boshliq kiritgan parolni darhol o'rnatamiz!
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
    return { ok: false, message: "Do'kon paroli noto'g'ri!" };
  }

  await saveSyncNetworkConfig({
    enabled: true,
    mode: "supabase",
    networkCode: check.code || code,
    workerName: cleanName,
    workerRole: params.role || "boss",
  });
  sessionStorage.setItem(WEB_STORE_SESSION_KEY, "1");
  sessionStorage.setItem(WEB_PIN_SESSION_KEY, "1");
  if (params.rememberDevice) localStorage.setItem(WEB_STORE_SAVED_KEY, "1");
  else localStorage.removeItem(WEB_STORE_SAVED_KEY);

  await pullCatalogFromNetwork({ skipPush: true }).catch(() => null);
  window.dispatchEvent(new CustomEvent("savdopro:web-pin-changed"));
  return { ok: true, message: `"${check.title || code}" do'koniga muvaffaqiyatli kirdingiz!` };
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
