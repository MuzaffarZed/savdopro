export const fmtMoney = (n: number | string | null | undefined) => {
  const v = Number(n ?? 0);
  const safe = Number.isFinite(v) ? v : 0;
  return new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 }).format(safe) + " so'm";
};

export const fmtNum = (n: number | string | null | undefined, digits = 3) => {
  const v = Number(n ?? 0);
  const safe = Number.isFinite(v) ? v : 0;
  return new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: digits }).format(safe);
};

export const fmtDate = (s: string | Date | null | undefined) => {
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("uz-UZ", { dateStyle: "medium", timeStyle: "short" }).format(d);
};

/**
 * Savdo kuni almashish soati: tungi soat 02:00 (02:00 dan keyingi 02:00 gacha bitta kun hisoblanadi).
 * Masalan: 29-noyabr 01:30 dagi sotuv hali 28-noyabr grafigida turadi; 02:00 da yangi toza kunga o'tadi.
 */
export const BUSINESS_DAY_CUTOFF_HOUR = 2;

/**
 * Oddiy kalendar sanasi (YYYY-MM-DD) — soat siljishisiz (grafik o'qlari / sanani tanlash uchun)
 */
export const calendarDateISO = (input?: Date | string | number, offsetDays = 0): string => {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, day] = input.trim().split("-").map(Number);
    const d = new Date(y, m - 1, day + offsetDays, 12, 0, 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const d = input !== undefined ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) return calendarDateISO(new Date(), offsetDays);
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

/**
 * Savdo kuni bo'yicha YYYY-MM-DD (soat 02:00 chegarasi bilan: 00:00..01:59 kechagi ish kuniga kiradi!)
 */
export const localDateISO = (input?: Date | string | number, offsetDays = 0): string => {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return calendarDateISO(input, offsetDays);
  }
  const d = input !== undefined ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) return localDateISO(new Date(), offsetDays);
  d.setHours(d.getHours() - BUSINESS_DAY_CUTOFF_HOUR);
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

export const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function isQopProduct(name?: string | null, category?: string | null): boolean {
  if (!name && !category) return false;
  const n = (name || "").toLowerCase();
  const c = (category || "").toLowerCase();
  if (
    c.includes("parashok") ||
    c.includes("kir yuvish") ||
    c.includes("poroshok") ||
    c.includes("парашок") ||
    c.includes("порошок")
  ) {
    return true;
  }
  const longKeywords = [
    "aprel", "avtomat", "nixol", "parashok", "poroshok",
    "shakar", "guruch", "kombikorm", "sement", "gips", "makaron", "chigit",
    "апрел", "автомат", "нихол", "парашок", "порошок",
    "шакар", "гуруч", "комбикорм", "цемент", "гипс", "макарон", "чигит",
    "50kg", "50 kg", "50кг", "50 кг", "25kg", "25 kg", "25кг", "25 кг",
  ];
  if (longKeywords.some((kw) => n.includes(kw) || c.includes(kw))) {
    return true;
  }
  if (/(?:^|[\s.,()/-])(un|yem|ун|ем)(?:$|[\s.,()/-])/i.test(`${n} ${c}`)) {
    return true;
  }
  return false;
}

export function getProductUnit(name?: string | null, category?: string | null, explicitUnit?: string | null): string {
  if (explicitUnit && explicitUnit.trim()) return explicitUnit.trim();
  if (isQopProduct(name, category)) return "qop";
  const n = (name || "").toLowerCase();
  if (n.includes("kg") || n.includes("kilogramm") || n.includes("кг")) return "kg";
  if (n.includes("litr") || n.includes("литр") || n.includes("1.5l") || n.includes("0.5l")) return "litr";
  if (n.includes("karobka") || n.includes("quti") || n.includes("каробка")) return "karobka";
  return "dona";
}
