/**
 * SavdoPro — Veb-sayt va Ilova PIN-kod Himoyasi
 * Ochiq internet manzilida (muzaffarzed.github.io/savdopro/) begona kirishidan saqlaydi.
 * Dasturchi: MuzaffarZed
 */
import { isAndroidNativeApp } from "./native-bridge";

const WEB_PIN_CONFIG_KEY = "savdopro_web_pin_cfg_v1";
const WEB_PIN_SESSION_KEY = "savdopro_web_pin_unlocked_v1";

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

export function shouldRequireWebPin(): boolean {
  if (typeof window === "undefined") return false;
  const cfg = getWebPinConfig();
  if (!cfg.enabled || !cfg.pinHash) return false;
  if (isAndroidNativeApp() && !cfg.applyOnNativeApk) return false;
  return sessionStorage.getItem(WEB_PIN_SESSION_KEY) !== "1";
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
    return true;
  }
  return false;
}

export function lockWebPinSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(WEB_PIN_SESSION_KEY);
}
