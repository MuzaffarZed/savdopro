/**
 * SavdoPro Tezkor Yangilanish Klienti (Hot Web OTA + Native APK Updater)
 * Android APK ichida `SavdoProNative` orqali 2 soniyalik OTA yangilashni ishlatadi;
 * Kompyuter / oddiy brauzerda esa `ota-manifest.json` + Service Worker keshini yangilaydi.
 * Dasturchi: MuzaffarZed
 */

import { getNativeBridge } from "./native-bridge";

export const APP_VERSION_NAME = "3.1.2";
export const APP_VERSION_CODE = 56;

export interface OtaUpdateState {
  isNative: boolean;
  versionName: string;
  versionCode: number;
  otaVersion: string;
  pendingOtaVersion: string | null;
  otaActive: boolean;
}

export interface WebUpdateCheckResult {
  hasUpdate: boolean;
  isNativeHandled: boolean;
  remoteVersion?: string;
  releaseNotes?: string;
  totalBytes?: number;
  message: string;
}

const MANIFEST_URLS = [
  `${import.meta.env.BASE_URL}ota-manifest.json`,
  "https://muzaffarzed.github.io/savdopro/ota/ota-manifest.json",
  "https://muzaffarzed.github.io/savdopro/ota-manifest.json",
];

export function getInstalledUpdateState(): OtaUpdateState {
  const bridge = getNativeBridge() as (ReturnType<typeof getNativeBridge> & {
    getUpdateStateJson?: () => string;
  }) | null;

  if (bridge?.getUpdateStateJson) {
    try {
      const parsed = JSON.parse(bridge.getUpdateStateJson());
      return {
        isNative: true,
        versionName: parsed.versionName || APP_VERSION_NAME,
        versionCode: Number(parsed.versionCode || APP_VERSION_CODE),
        otaVersion: parsed.otaVersion || APP_VERSION_NAME,
        pendingOtaVersion: parsed.pendingOtaVersion || null,
        otaActive: Boolean(parsed.otaActive),
      };
    } catch {
      // fallback below
    }
  }

  return {
    isNative: Boolean(bridge?.isNative?.()),
    versionName: bridge?.getVersionName?.() || APP_VERSION_NAME,
    versionCode: Number(bridge?.getVersionCode?.() || APP_VERSION_CODE),
    otaVersion: (typeof localStorage !== "undefined" && localStorage.getItem("savdopro_web_ota_ver")) || APP_VERSION_NAME,
    pendingOtaVersion: null,
    otaActive: false,
  };
}

export async function checkForFastUpdateNow(): Promise<WebUpdateCheckResult> {
  const bridge = getNativeBridge() as (ReturnType<typeof getNativeBridge> & {
    checkForUpdates?: () => void;
    applyPendingOta?: () => void;
  }) | null;

  if (bridge?.isNative?.() && bridge.checkForUpdates) {
    bridge.checkForUpdates();
    return {
      hasUpdate: false,
      isNativeHandled: true,
      message: "Yangilanish tekshiruvi ishga tushirildi...",
    };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      hasUpdate: false,
      isNativeHandled: false,
      message: "Internet ulanmagan — oflayn rejimdasiz.",
    };
  }

  for (const url of MANIFEST_URLS) {
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) continue;
      const manifest = (await res.json()) as {
        versionName?: string;
        otaVersion?: string;
        releaseNotes?: string;
        totalBytes?: number;
      };
      const localState = getInstalledUpdateState();
      const remoteOta = manifest.otaVersion || manifest.versionName || APP_VERSION_NAME;
      const remoteVer = (manifest.versionName || "").trim();
      const cmpVer = (a: string, b: string) => {
        const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
        const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const da = pa[i] ?? 0;
          const db = pb[i] ?? 0;
          if (da !== db) return da - db;
        }
        return 0;
      };
      const isNewer =
        (remoteVer.length > 0 && cmpVer(remoteVer, APP_VERSION_NAME) > 0) ||
        (typeof localStorage !== "undefined" &&
          Boolean(localStorage.getItem("savdopro_web_ota_ver")) &&
          remoteOta !== localState.otaVersion &&
          (!remoteVer || cmpVer(remoteVer, APP_VERSION_NAME) >= 0));
      if (isNewer) {
        return {
          hasUpdate: true,
          isNativeHandled: false,
          remoteVersion: remoteOta,
          releaseNotes: manifest.releaseNotes,
          totalBytes: manifest.totalBytes,
          message: `Yangi versiya mavjud: v${remoteOta}`,
        };
      }
      return {
        hasUpdate: false,
        isNativeHandled: false,
        remoteVersion: remoteOta,
        message: `Sizda eng so'nggi versiya (${localState.versionName}) ishlamoqda.`,
      };
    } catch {
      // try next URL
    }
  }

  return {
    hasUpdate: false,
    isNativeHandled: false,
    message: "Yangilanish serveri bilan bog'lanib bo'lmadi.",
  };
}

export async function applyWebBrowserReload(newOtaVersion?: string): Promise<void> {
  const bridge = getNativeBridge() as (ReturnType<typeof getNativeBridge> & {
    applyPendingOta?: () => void;
  }) | null;
  if (bridge?.applyPendingOta) {
    bridge.applyPendingOta();
    return;
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update()));
    }
    if (newOtaVersion && typeof localStorage !== "undefined") {
      localStorage.setItem("savdopro_web_ota_ver", newOtaVersion);
    }
  } catch {
    // ignore
  }
  window.location.reload();
}
