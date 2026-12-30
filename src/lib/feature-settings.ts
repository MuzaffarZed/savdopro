import { useEffect, useState } from "react";

/**
 * SavdoPro Funksiyalar Boshqaruv Markazi (Modular Feature Toggles)
 * Har bir funksiyani foydalanuvchi xohlagan vaqtda yoqib-o'chirishi mumkin.
 * Dasturchi: MuzaffarZed
 */

export interface SavdoProFeatureFlags {
  // Kassa (POS)
  posCameraBarcode: boolean;
  posVoiceSearch: boolean;
  posBluetoothPrinter: boolean;
  posAutoPrintOnSale: boolean;
  posTelegramOrders: boolean;
  posEggDailyPrice: boolean;
  posProductReorder: boolean;
  posHoldCarts: boolean;
  posLastOrderRepeat: boolean;
  offlineAiAssistant: boolean;
  posAnomalyGuard: boolean;

  // Mijozlar va Nasiya
  customersMapRoute: boolean;
  customersDebtPromise: boolean;
  customersShopPhotos: boolean;
  customersAutoSms: boolean;
  customersCreditLimitGuard: boolean;

  // Telegram Bot va Boshliq Nazorati
  telegramCustomerOrdering: boolean;
  bossTelegramReports: boolean;
  bossInkassoTab: boolean;

  // Qulaylik, Tezlik va Ko'rinish
  soundFeedback: boolean;
  compactMode: boolean;
  sidebarHideUnused: boolean;
}

export const DEFAULT_FEATURE_FLAGS: SavdoProFeatureFlags = {
  posCameraBarcode: true,
  posVoiceSearch: true,
  posBluetoothPrinter: true,
  posAutoPrintOnSale: false,
  posTelegramOrders: true,
  posEggDailyPrice: true,
  posProductReorder: true,
  posHoldCarts: true,
  posLastOrderRepeat: true,
  offlineAiAssistant: true,
  posAnomalyGuard: true,

  customersMapRoute: true,
  customersDebtPromise: true,
  customersShopPhotos: true,
  customersAutoSms: true,
  customersCreditLimitGuard: true,

  telegramCustomerOrdering: true,
  bossTelegramReports: true,
  bossInkassoTab: true,

  soundFeedback: true,
  compactMode: false,
  sidebarHideUnused: false,
};

export type FeaturePresetId = "minimal" | "standard" | "full";

export const FEATURE_PRESETS: Record<
  FeaturePresetId,
  { title: string; subtitle: string; flags: SavdoProFeatureFlags }
> = {
  minimal: {
    title: "Oddiy Kassa (Minimal)",
    subtitle: "Faqat asosiy sotuv, mijozlar va mahsulotlar — ortiqcha tugmalarsiz",
    flags: {
      posCameraBarcode: false,
      posVoiceSearch: false,
      posBluetoothPrinter: false,
      posAutoPrintOnSale: false,
      posTelegramOrders: false,
      posEggDailyPrice: false,
      posProductReorder: false,
      posHoldCarts: false,
      posLastOrderRepeat: true,
      offlineAiAssistant: false,
      posAnomalyGuard: true,
      customersMapRoute: false,
      customersDebtPromise: false,
      customersShopPhotos: false,
      customersAutoSms: false,
      customersCreditLimitGuard: true,
      telegramCustomerOrdering: false,
      bossTelegramReports: false,
      bossInkassoTab: false,
      soundFeedback: false,
      compactMode: false,
      sidebarHideUnused: true,
    },
  },
  standard: {
    title: "Standart Savdo",
    subtitle: "Kassa + SMS + Telegram bot + Chek chiqarish, murakkab sozlamalarsiz",
    flags: {
      ...DEFAULT_FEATURE_FLAGS,
      posCameraBarcode: true,
      posVoiceSearch: false,
      posBluetoothPrinter: true,
      posAutoPrintOnSale: false,
      posTelegramOrders: true,
      posEggDailyPrice: true,
      customersMapRoute: false,
      bossInkassoTab: true,
      compactMode: false,
      sidebarHideUnused: true,
    },
  },
  full: {
    title: "Maksimal (Hammasi Yoqilgan)",
    subtitle: "Xarita, Kamera skaner, Ovoz, Inkasso, Termoprinter va 2-tomonlama Telegram",
    flags: {
      ...DEFAULT_FEATURE_FLAGS,
      posAutoPrintOnSale: false,
    },
  },
};

export interface FeatureMetaItem {
  key: keyof SavdoProFeatureFlags;
  group: "pos" | "customers" | "telegram_boss" | "ux";
  title: string;
  description: string;
}

export const FEATURE_CATALOG: FeatureMetaItem[] = [
  {
    key: "posCameraBarcode",
    group: "pos",
    title: "Kamera shtrix-kod skaneri",
    description: "POS qidiruv yonida kamera orqali shtrix-kod/QR o'qish tugmasi",
  },
  {
    key: "posVoiceSearch",
    group: "pos",
    title: "Ovozli qidiruv (Mikrofon)",
    description: "Tovar nomini gapirib qidirish tugmasi",
  },
  {
    key: "posBluetoothPrinter",
    group: "pos",
    title: "Bluetooth Termoprinter (58mm/80mm)",
    description: "Kassada 'Printer' sozlamasi va Bluetooth chek chiqarish",
  },
  {
    key: "posAutoPrintOnSale",
    group: "pos",
    title: "Sotuv yakunlangach avtomatik chek chiqarish",
    description: "'Sotish' bosilishi bilan darhol Bluetooth/tizim chekini chiqaradi",
  },
  {
    key: "posTelegramOrders",
    group: "pos",
    title: "Telegram buyurtmalar qabuli ('Zakaz')",
    description: "Mijozlar botdan yuborgan buyurtmalarni kassada ko'rish va savatga yuklash",
  },
  {
    key: "posEggDailyPrice",
    group: "pos",
    title: "Tuxum kunlik narxi paneli",
    description: "POS tepasida D1/D2/D3 kunlik narxlarni tezkor yangilash tugmasi",
  },
  {
    key: "posProductReorder",
    group: "pos",
    title: "Mahsulotlar ketma-ketligini qotirish ('Tartib')",
    description: "Kassadagi mahsulotlar joylashuvini qo'lda tartiblash tugmasi",
  },
  {
    key: "posHoldCarts",
    group: "pos",
    title: "Savatni vaqtincha saqlab turish",
    description: "Bir mijozni chetga olib turib boshqasiga sotuv qilish ('Saqlash')",
  },
  {
    key: "posLastOrderRepeat",
    group: "pos",
    title: "'O'tgan zakaz' ni 1 bosishda takrorlash",
    description: "Mijoz tanlanganda uning avvalgi xaridini savatga ko'chirish tugmasi",
  },
  {
    key: "offlineAiAssistant",
    group: "pos",
    title: "Oflayn AI Yordamchi (Ovoz/Matn va Prognoz)",
    description: "Internetsiz o'zbekcha buyruqdan savat/rasxod to'ldirish, ertangi yuk va qarz tahlili",
  },
  {
    key: "posAnomalyGuard",
    group: "pos",
    title: "AI Narx va Dublikat Qorovuli",
    description: "Kassada narx adashib juda past urilsa yoki bir xil sotuv 5 daqiqada takrorlansa ogohlantiradi",
  },
  {
    key: "customersMapRoute",
    group: "customers",
    title: "Mijozlar GPS Xaritasi & Marshrut",
    description: "Mijozlar bo'limida barcha do'konlarni xarita va masofada ko'rish",
  },
  {
    key: "customersDebtPromise",
    group: "customers",
    title: "Qarz berish va'da sanasi",
    description: "Mijoz profilida +1/+3/+7 kun va'da muddatini belgilash va eslatma",
  },
  {
    key: "customersShopPhotos",
    group: "customers",
    title: "Mijoz do'koni rasmlari",
    description: "Mijoz yaratishda va ro'yxatda do'kon rasmini ko'rsatish",
  },
  {
    key: "customersAutoSms",
    group: "customers",
    title: "Avtomatik SIM-karta SMS",
    description: "Kassa va Mijozlar bo'limida 'SMS: ON/OFF' tugmalari",
  },
  {
    key: "customersCreditLimitGuard",
    group: "customers",
    title: "Qarz limiti ogohlantirishi",
    description: "Mijozning belgilangan limitidan qarz oshganda kassada ogohlantirish",
  },
  {
    key: "telegramCustomerOrdering",
    group: "telegram_boss",
    title: "Botda '🛒 Buyurtma berish' menyusi",
    description: "O'chirilsa mijoz botida faqat balans va tarix ko'rinadi",
  },
  {
    key: "bossTelegramReports",
    group: "telegram_boss",
    title: "Boshliq Telegram hisoboti & signallar",
    description: "Boshliq nazoratida '/boshliq' hisoboti va anomaliya ogohlantirishlari",
  },
  {
    key: "bossInkassoTab",
    group: "telegram_boss",
    title: "Inkasso (Sotuvchi pul topshirish hisobi)",
    description: "Boshliq nazorat panelida xodimdan naqd pul qabul qilish bo'limi",
  },
  {
    key: "soundFeedback",
    group: "ux",
    title: "Skaner va kassa ovoz signali",
    description: "Shtrix-kod skanerlaganda va sotuv yakunida yengil kassa ovozi",
  },
  {
    key: "compactMode",
    group: "ux",
    title: "Ixcham rejim (Ko'proq mahsulot sig'adi)",
    description: "POS kartochkalarini ixchamlashtirib bir ekranda ko'proq tovar ko'rsatadi",
  },
  {
    key: "sidebarHideUnused",
    group: "ux",
    title: "Soddalashtirilgan yon menyu",
    description: "Sklad/transfer/brak kabi qo'shimcha bo'limlarni menyudan yashiradi",
  },
];

const STORAGE_KEY = "savdopro_feature_flags_v1";
const CHANGE_EVENT = "savdopro:features-changed";

export function getFeatureFlags(): SavdoProFeatureFlags {
  if (typeof window === "undefined") return { ...DEFAULT_FEATURE_FLAGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FEATURE_FLAGS };
    const parsed = JSON.parse(raw) as Partial<SavdoProFeatureFlags>;
    return { ...DEFAULT_FEATURE_FLAGS, ...parsed };
  } catch {
    return { ...DEFAULT_FEATURE_FLAGS };
  }
}

export function saveFeatureFlags(patch: Partial<SavdoProFeatureFlags>): SavdoProFeatureFlags {
  const next = { ...getFeatureFlags(), ...patch };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
    } catch {}
  }
  return next;
}

export function applyFeaturePreset(preset: FeaturePresetId): SavdoProFeatureFlags {
  const target = FEATURE_PRESETS[preset].flags;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: target }));
    } catch {}
  }
  return target;
}

export function resetFeatureFlags(): SavdoProFeatureFlags {
  return applyFeaturePreset("full");
}

export function useFeatureFlags(): SavdoProFeatureFlags {
  const [flags, setFlags] = useState<SavdoProFeatureFlags>(() => getFeatureFlags());

  useEffect(() => {
    const onChange = (ev: Event) => {
      const custom = ev as CustomEvent<SavdoProFeatureFlags>;
      setFlags(custom.detail ?? getFeatureFlags());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setFlags(getFeatureFlags());
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return flags;
}
