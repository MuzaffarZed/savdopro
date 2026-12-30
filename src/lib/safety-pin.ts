/**
 * Boshliq Xavfsizlik PIN-kodi va Avto-Zaxira holati boshqaruvi
 * Oddiy ishchilar mijozni o'chirishi, eski sotuvni bekor qilishi yoki
 * katalog narxini adashib buzib qo'yishining oldini oladi.
 * Standart holatda PIN o'chiq — Boshliq Sozlamalarda o'zi yoqishi mumkin.
 * Dasturchi: MuzaffarZed
 */

const SAFETY_PIN_KEY = "savdopro_safety_pin_v1";
const AUTO_BACKUP_META_KEY = "savdopro_auto_backup_meta_v1";
const EMERGENCY_SNAPSHOT_KEY = "savdopro_emergency_snapshot_v1";

export interface SafetyPinRecord {
  hash: string;
  salt: string;
  updatedAt: string;
}

export interface AutoBackupMeta {
  savedAt: string;
  fileName: string;
  salesCount: number;
  customersCount: number;
  nativeSaved: boolean;
}

function hashPinSync(pin: string, salt: string): string {
  const input = `${salt}::savdopro::${pin}`;
  // Ko'p bosqichli FNV-1a + DJB2 xesh (HTTPS bo'lmagan file:// WebView da ham xatosiz ishlaydi)
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let round = 0; round < 64; round++) {
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      h1 ^= c + round;
      h1 = Math.imul(h1, 0x01000193);
      h2 = (Math.imul(h2, 33) ^ (c + round)) >>> 0;
    }
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}-${h2.toString(16).padStart(8, "0")}`;
}

export function isSafetyPinEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SAFETY_PIN_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<SafetyPinRecord>;
    return Boolean(parsed?.hash && parsed?.salt);
  } catch {
    return false;
  }
}

export function setSafetyPin(pin: string): void {
  const clean = pin.trim();
  if (!/^\d{4,8}$/.test(clean)) {
    throw new Error("PIN-kod 4 dan 8 tagacha raqamdan iborat bo'lishi kerak");
  }
  const salt = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const record: SafetyPinRecord = {
    salt,
    hash: hashPinSync(clean, salt),
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(SAFETY_PIN_KEY, JSON.stringify(record));
  window.dispatchEvent(new CustomEvent("savdopro:safety-pin-changed"));
}

export function verifySafetyPin(pin: string): boolean {
  try {
    const raw = localStorage.getItem(SAFETY_PIN_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as Partial<SafetyPinRecord>;
    if (!parsed?.hash || !parsed?.salt) return true;
    return hashPinSync(pin.trim(), parsed.salt) === parsed.hash;
  } catch {
    return false;
  }
}

export function clearSafetyPin(): void {
  localStorage.removeItem(SAFETY_PIN_KEY);
  window.dispatchEvent(new CustomEvent("savdopro:safety-pin-changed"));
}

export function getLastAutoBackupMeta(): AutoBackupMeta | null {
  try {
    const raw = localStorage.getItem(AUTO_BACKUP_META_KEY);
    return raw ? (JSON.parse(raw) as AutoBackupMeta) : null;
  } catch {
    return null;
  }
}

export function saveAutoBackupMeta(meta: AutoBackupMeta, jsonText?: string): void {
  try {
    localStorage.setItem(AUTO_BACKUP_META_KEY, JSON.stringify(meta));
    // Agar hajmi 2.5 MB dan kichik bo'lsa, favqulodda zaxirani localStorage ga ham yozib qo'yamiz
    if (jsonText && jsonText.length < 2_500_000) {
      localStorage.setItem(EMERGENCY_SNAPSHOT_KEY, jsonText);
    }
    window.dispatchEvent(new CustomEvent("savdopro:auto-backup-updated"));
  } catch {
    // localStorage kvota to'lsa ham asosiy faylga yozish muvaffaqiyatli bo'ladi
  }
}
