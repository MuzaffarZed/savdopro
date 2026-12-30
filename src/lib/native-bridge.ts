/**
 * SavdoPro Native Bridge (Android APK WebView + Desktop Browser Universal File & Print Adapter)
 * Android WebView'da blob: URL orqali DownloadManager qulashini (IllegalArgumentException) oldini oladi.
 * Dasturchi: MuzaffarZed
 */

import { toUzbekSpokenText } from "./uzbek-speech";

export interface SavdoProNativeBridgeAPI {
  checkForUpdates?: () => void;
  getUpdateStateJson?: () => string;
  applyPendingOta?: () => void;
  getVersionName?: () => string;
  getVersionCode?: () => number;
  isNative?: () => boolean;
  saveAutoBackupJson?: (fileName: string, jsonText: string) => boolean;
  saveBase64File?: (base64Data: string, fileName: string, mimeType: string) => boolean;
  printHtml?: (html: string, jobName: string) => boolean;
  hasSmsPermission?: () => boolean;
  requestSmsPermission?: () => void;
  openAppPermissionsSettings?: () => boolean;
  openAppDetailsSettings?: () => boolean;
  getSmsDiagnosticsJson?: () => string;
  sendSms?: (phone: string, message: string) => boolean;
  sendSmsDetailed?: (phone: string, message: string) => string;
  openSmsApp?: (phone: string, message: string) => boolean;
  syncTelegramBotCache?: (cacheJson: string) => boolean;
  getTelegramLastUpdateId?: () => number;
  setTelegramLastUpdateId?: (updateId: number) => void;
  consumePendingTelegramUpdates?: () => string;
  consumePendingTelegramOrders?: () => string;
  notifyNewTelegramOrder?: (customerName: string, itemsSummary: string, totalAmountText: string) => void;
  isTelegramBgPollingActive?: () => boolean;
  isBatteryOptimizationIgnored?: () => boolean;
  requestBatteryOptimizationExemption?: () => boolean;
  completeOriginMigration?: (bundleJson: string) => boolean;
  consumePendingOriginMigration?: () => string;
  hasBluetoothPermission?: () => boolean;
  requestBluetoothPermission?: () => void;
  listBluetoothPrintersJson?: () => string;
  getSavedThermalPrinterJson?: () => string;
  saveThermalPrinter?: (name: string, address: string, widthCols: number) => boolean;
  printThermalReceipt?: (plainAsciiText: string, overrideAddress?: string | null) => string;
  startSpeechRecognition?: (lang?: string) => boolean;
  speakUzbek?: (text: string) => boolean;
  stopSpeaking?: () => boolean;
  getTtsDiagnosticsJson?: () => string;
  openTtsSettings?: () => boolean;
}

export function getNativeBridge(): SavdoProNativeBridgeAPI | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { SavdoProNative?: SavdoProNativeBridgeAPI }).SavdoProNative;
  return bridge ?? null;
}

export function isAndroidNativeApp(): boolean {
  const b = getNativeBridge();
  return !!(b && typeof b.isNative === "function" && b.isNative());
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function saveExportBlob(blob: Blob, fileName: string, mimeType = "application/octet-stream"): Promise<boolean> {
  const bridge = getNativeBridge();
  if (bridge?.saveBase64File) {
    try {
      const buf = await blob.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const ok = bridge.saveBase64File(b64, fileName, mimeType);
      if (ok) return true;
      throw new Error("Android xotirasiga faylni saqlab bo'lmadi");
    } catch (err) {
      if (isAndroidNativeApp()) {
        throw err instanceof Error ? err : new Error("Faylni saqlashda xato");
      }
      console.warn("Native saveBase64File fallback:", err);
    }
  } else if (isAndroidNativeApp()) {
    throw new Error("Ilova versiyasi fayl eksportini qo'llab-quvvatlamaydi");
  }

  if (typeof document !== "undefined") {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrlFallback(url)), 1000);
    return true;
  }
  return false;
}

function blobUrlFallback(url: string): string {
  return url;
}

export function saveExportDataUrl(dataUri: string, fileName: string, mimeType = "application/pdf"): boolean {
  const bridge = getNativeBridge();
  const base64Match = dataUri.includes(",") ? dataUri.split(",")[1] : dataUri;
  if (bridge?.saveBase64File && base64Match) {
    try {
      const ok = bridge.saveBase64File(base64Match, fileName, mimeType);
      if (ok) return true;
    } catch (err) {
      console.warn("Native saveBase64File error:", err);
    }
  }
  if (typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = dataUri;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  }
  return false;
}

export function printHtmlDocument(html: string, jobName = "SavdoPro Chek"): boolean {
  const bridge = getNativeBridge();
  if (bridge?.printHtml) {
    try {
      if (bridge.printHtml(html, jobName)) return true;
    } catch (err) {
      console.warn("Native printHtml error:", err);
    }
  }

  if (typeof window !== "undefined") {
    const w = window.open("", "_blank", "width=420,height=680");
    if (!w) return false;
    w.document.open();
    w.document.write(html);
    w.document.close();
    return true;
  }
  return false;
}

export function hasNativeSmsPermission(): boolean {
  const bridge = getNativeBridge();
  return !!(bridge?.hasSmsPermission && bridge.hasSmsPermission());
}

export function requestNativeSmsPermission(): void {
  const bridge = getNativeBridge();
  bridge?.requestSmsPermission?.();
}

export interface NativeSmsDiagnostics {
  hasSendSms: boolean;
  appOpsAllowed?: boolean;
  restrictedLikely?: boolean;
  hasPhoneState: boolean;
  defaultSmsSubId: number;
  activeSimCount: number;
  manufacturer: string;
  model: string;
  sdkInt: number;
  profileId?: string;
  profileLabel?: string;
}

export function getNativeSmsDiagnostics(): NativeSmsDiagnostics | null {
  const bridge = getNativeBridge();
  if (!bridge?.getSmsDiagnosticsJson) return null;
  try {
    return JSON.parse(bridge.getSmsDiagnosticsJson()) as NativeSmsDiagnostics;
  } catch {
    return null;
  }
}

export function openNativeAppPermissionsSettings(): boolean {
  const bridge = getNativeBridge();
  try {
    return Boolean(bridge?.openAppPermissionsSettings?.());
  } catch {
    return false;
  }
}

export function openNativeAppDetailsSettings(): boolean {
  const bridge = getNativeBridge();
  try {
    if (bridge?.openAppDetailsSettings) return Boolean(bridge.openAppDetailsSettings());
    return Boolean(bridge?.openAppPermissionsSettings?.());
  } catch {
    return false;
  }
}

export interface BluetoothPrinterInfo {
  name: string;
  address: string;
  width?: number;
}

export function listBluetoothPrinters(): BluetoothPrinterInfo[] {
  const bridge = getNativeBridge();
  if (!bridge?.listBluetoothPrintersJson) return [];
  try {
    return JSON.parse(bridge.listBluetoothPrintersJson()) as BluetoothPrinterInfo[];
  } catch {
    return [];
  }
}

export function getSavedThermalPrinter(): BluetoothPrinterInfo | null {
  const bridge = getNativeBridge();
  if (!bridge?.getSavedThermalPrinterJson) return null;
  try {
    const parsed = JSON.parse(bridge.getSavedThermalPrinterJson()) as BluetoothPrinterInfo;
    return parsed?.address ? parsed : null;
  } catch {
    return null;
  }
}

export function saveThermalPrinterConfig(name: string, address: string, widthCols = 32): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.saveThermalPrinter) return false;
  try {
    return Boolean(bridge.saveThermalPrinter(name, address, widthCols));
  } catch {
    return false;
  }
}

export function printThermalEscPos(
  plainAsciiText: string,
  overrideAddress?: string
): { ok: boolean; queued?: boolean; error?: string } {
  const bridge = getNativeBridge();
  if (!bridge?.printThermalReceipt) {
    return { ok: false, error: "Termoprinter faqat Android APK da ishlaydi" };
  }
  try {
    return JSON.parse(bridge.printThermalReceipt(plainAsciiText, overrideAddress ?? null)) as {
      ok: boolean;
      queued?: boolean;
      error?: string;
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Printer xatosi" };
  }
}

const CYR_TO_LAT: Record<string, string> = {
  А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "Yo", Ж: "J", З: "Z", И: "I",
  Й: "Y", К: "K", Л: "L", М: "M", Н: "N", О: "O", П: "P", Р: "R", С: "S", Т: "T",
  У: "U", Ф: "F", Х: "X", Ц: "Ts", Ч: "Ch", Ш: "Sh", Щ: "Sh", Ъ: "'", Ы: "I", Ь: "",
  Э: "E", Ю: "Yu", Я: "Ya", Ў: "O'", Қ: "Q", Ғ: "G'", Ҳ: "H",
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "'", ы: "i", ь: "",
  э: "e", ю: "yu", я: "ya", ў: "o'", қ: "q", ғ: "g'", ҳ: "h",
};

export function sanitizeSmsGsm7(text: string): string {
  const normalized = text
    .replace(/[\u00A0\u202F\u2007\u2009]/g, " ")
    .replace(/[‘’`ʻʼ]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[—–]/g, "-");
  let out = "";
  for (const ch of normalized) {
    out += CYR_TO_LAT[ch] ?? ch;
  }
  const ascii = out.replace(/[^\x20-\x7E\n]/g, "").trim();
  return ascii || text.trim();
}

export function formatUzPhoneForSms(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith("998")) return `+${digits}`;
  if (digits.length >= 7) return phone.trim().startsWith("+") ? `+${digits}` : `+${digits}`;
  return "";
}

export function sendDeviceSms(
  phone: string,
  message: string,
  autoSilent = true
): { ok: boolean; mode: "sim_auto" | "sms_app"; error?: string } {
  const clean = formatUzPhoneForSms(phone);
  const safeMsg = sanitizeSmsGsm7(message);
  if (!clean) {
    return { ok: false, mode: "sms_app", error: "Telefon raqami noto'g'ri yoki kiritilmagan" };
  }
  const bridge = getNativeBridge();
  if (autoSilent && bridge?.sendSmsDetailed) {
    try {
      const parsed = JSON.parse(bridge.sendSmsDetailed(clean, safeMsg)) as {
        ok?: boolean;
        mode?: "sim_auto" | "sms_app" | "permission_requested";
        reason?: string;
      };
      if (parsed.ok) {
        return {
          ok: true,
          mode: parsed.mode === "sms_app" ? "sms_app" : "sim_auto",
          error: parsed.reason,
        };
      }
      if (bridge.openSmsApp && bridge.openSmsApp(clean, safeMsg)) {
        return { ok: true, mode: "sms_app", error: parsed.reason };
      }
      return { ok: false, mode: "sim_auto", error: parsed.reason || "SMS yuborib bo'lmadi" };
    } catch {
      // fallback below
    }
  }
  if (autoSilent && bridge?.sendSms) {
    try {
      if (bridge.sendSms(clean, safeMsg)) {
        return { ok: true, mode: "sim_auto" };
      }
      // Agar ruxsat yo'q bo'lsa yoki yuborib bo'lmasa SMS ilovasini ochib beramiz
      if (bridge.openSmsApp && bridge.openSmsApp(clean, safeMsg)) {
        return { ok: true, mode: "sms_app" };
      }
      return { ok: false, mode: "sim_auto", error: "SIM-karta orqali SMS yuborishga ruxsat berilmagan" };
    } catch (err) {
      return { ok: false, mode: "sim_auto", error: err instanceof Error ? err.message : "SMS xatosi" };
    }
  }
  if (bridge?.openSmsApp) {
    try {
      const ok = bridge.openSmsApp(clean, safeMsg);
      if (ok) return { ok: true, mode: "sms_app" };
    } catch {}
  }
  if (typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = `sms:${clean}?body=${encodeURIComponent(safeMsg)}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return { ok: true, mode: "sms_app" };
  }
  return { ok: false, mode: "sms_app", error: "SMS yuborib bo'lmadi" };
}

/**
 * Telegram botdan yangi zakaz kelganda (ilova ochiq yoki fonda bo'lishidan qat'i nazar)
 * musiqa, sof o'zbekcha ovoz, vibratsiya va bildirishnoma ishga tushiradi.
 * Dasturchi: MuzaffarZed
 */
export function notifyNewTelegramOrderNative(
  customerName: string,
  itemsSummary: string,
  totalAmountText: string
): void {
  const bridge = getNativeBridge();
  if (bridge?.notifyNewTelegramOrder) {
    try {
      bridge.notifyNewTelegramOrder(customerName, itemsSummary, totalAmountText);
      return;
    } catch {}
  }
  // Browser fallback (non-APK): vibration + notification
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([280, 120, 320, 120, 500]);
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(`Yangi zakaz: ${customerName}`, {
        body: `Summa: ${totalAmountText}\n${itemsSummary}`,
      });
    }
  } catch {}
}

export function saveNativeAutoBackup(fileName: string, jsonText: string): boolean {
  const bridge = getNativeBridge();
  if (bridge?.saveAutoBackupJson) {
    try {
      return Boolean(bridge.saveAutoBackupJson(fileName, jsonText));
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Android APK da tizim mikrofon ko'prigi (`RecognizerIntent`),
 * desktop brauzerda esa Web Speech API orqali o'zbekcha ovozli kiritishni boshlaydi.
 */
export function startUnifiedVoiceInput(lang = "uz-UZ"): Promise<string> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Ovozli kiritish faqat brauzer/ilovada ishlaydi"));
  }
  const bridge = getNativeBridge();
  if (bridge?.startSpeechRecognition) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener("savdopro:voice-result", onOk);
        window.removeEventListener("savdopro:voice-error", onErr);
        window.clearTimeout(timer);
      };
      const onOk = (ev: Event) => {
        if (settled) return;
        settled = true;
        cleanup();
        const detail = (ev as CustomEvent<{ text?: string }>).detail;
        const txt = String(detail?.text || "").trim();
        if (txt) resolve(txt);
        else reject(new Error("Ovoz eshitilmadi"));
      };
      const onErr = (ev: Event) => {
        if (settled) return;
        settled = true;
        cleanup();
        const detail = (ev as CustomEvent<{ error?: string }>).detail;
        reject(new Error(detail?.error || "Ovozli kiritish to'xtatildi"));
      };
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Ovoz kutish vaqti tugadi"));
      }, 25000);
      window.addEventListener("savdopro:voice-result", onOk);
      window.addEventListener("savdopro:voice-error", onErr);
      try {
        const started = bridge.startSpeechRecognition!(lang);
        if (!started) {
          settled = true;
          cleanup();
          reject(new Error("Mikrofon ishga tushmadi"));
        }
      } catch (e) {
        settled = true;
        cleanup();
        reject(e instanceof Error ? e : new Error("Mikrofon xatosi"));
      }
    });
  }

  return new Promise((resolve, reject) => {
    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      reject(new Error("Bu qurilma/brauzerda ovozli kiritish mavjud emas — matn yozing"));
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      let done = false;
      rec.onresult = (ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => {
        if (done) return;
        done = true;
        const spoken = String(ev.results?.[0]?.[0]?.transcript || "").trim();
        if (spoken) resolve(spoken);
        else reject(new Error("Ovoz eshitilmadi"));
      };
      rec.onerror = () => {
        if (done) return;
        done = true;
        reject(new Error("Ovoz eshitilmadi yoki mikrofon ruxsati berilmagan"));
      };
      rec.onend = () => {
        if (done) return;
        done = true;
        reject(new Error("Ovoz aniqlanmadi"));
      };
      rec.start();
    } catch {
      reject(new Error("Mikrofon ishga tushmadi"));
    }
  });
}

/**
 * Android APK da tizim TextToSpeech orqali, brauzerda Web Speech API orqali matnni ovoz chiqarib o'qiydi.
 */
export function speakTextAloud(text: string): boolean {
  const spoken = toUzbekSpokenText(text);
  if (!spoken) return false;

  const bridge = getNativeBridge();
  if (bridge?.speakUzbek) {
    try {
      return Boolean(bridge.speakUzbek(spoken));
    } catch {}
  }

  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.lang = "uz-UZ";
      utter.rate = 0.96;
      window.speechSynthesis.speak(utter);
      return true;
    }
  } catch {}
  return false;
}

export interface NativeTtsDiagnostics {
  isNative: boolean;
  hasUzbekVoice: boolean;
  ttsLangUsed: string;
  ttsReady: boolean;
}

export function getNativeTtsDiagnostics(): NativeTtsDiagnostics {
  const bridge = getNativeBridge();
  if (bridge?.getTtsDiagnosticsJson) {
    try {
      const parsed = JSON.parse(bridge.getTtsDiagnosticsJson()) as Partial<NativeTtsDiagnostics>;
      return {
        isNative: true,
        hasUzbekVoice: Boolean(parsed.hasUzbekVoice),
        ttsLangUsed: String(parsed.ttsLangUsed || "tr-TR"),
        ttsReady: Boolean(parsed.ttsReady),
      };
    } catch {}
  }
  return {
    isNative: false,
    hasUzbekVoice: true,
    ttsLangUsed: "web-speech",
    ttsReady: typeof window !== "undefined" && "speechSynthesis" in window,
  };
}

export function openNativeTtsSettings(): boolean {
  const bridge = getNativeBridge();
  if (bridge?.openTtsSettings) {
    try {
      return Boolean(bridge.openTtsSettings());
    } catch {}
  }
  return false;
}

export function stopTextSpeech(): void {
  const bridge = getNativeBridge();
  if (bridge?.stopSpeaking) {
    try {
      bridge.stopSpeaking();
    } catch {}
  }
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {}
}
