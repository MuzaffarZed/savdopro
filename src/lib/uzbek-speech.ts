/**
 * SavdoPro Sof O'zbekcha Nutq Normalizatori (100% Oflayn, Zero-Bloat)
 * Raqamlar, pullar, o'lchov birliklari, sanalar va kodlarni TTS (ovoz sintezi)
 * rus/ingliz aksentisiz sof o'zbekcha talaffuz qilishi uchun to'liq og'zaki matnga o'giradi.
 * Dasturchi: MuzaffarZed
 */

const ONES = [
  "",
  "bir",
  "ikki",
  "uch",
  "to'rt",
  "besh",
  "olti",
  "yetti",
  "sakkiz",
  "to'qqiz",
];

const TENS = [
  "",
  "o'n",
  "yigirma",
  "o'ttiz",
  "qirq",
  "ellik",
  "oltmish",
  "yetmish",
  "sakson",
  "to'qson",
];

function chunkUnder1000(n: number): string {
  const num = Math.floor(Math.abs(n)) % 1000;
  if (num === 0) return "";
  const parts: string[] = [];
  const h = Math.floor(num / 100);
  const t = Math.floor((num % 100) / 10);
  const o = num % 10;
  if (h > 0) parts.push(`${ONES[h]} yuz`);
  if (t > 0) parts.push(TENS[t]);
  if (o > 0) parts.push(ONES[o]);
  return parts.join(" ");
}

export function uzbekIntegerToWords(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Math.trunc(n) === 0) return "nol";
  const neg = n < 0 ? "minus " : "";
  let rem = Math.floor(Math.abs(n));
  if (rem >= 1_000_000_000_000) return `${neg}${rem}`;

  const mlrd = Math.floor(rem / 1_000_000_000);
  rem %= 1_000_000_000;
  const mln = Math.floor(rem / 1_000_000);
  rem %= 1_000_000;
  const ming = Math.floor(rem / 1_000);
  const rest = rem % 1_000;

  const parts: string[] = [];
  if (mlrd > 0) parts.push(`${chunkUnder1000(mlrd)} milliard`);
  if (mln > 0) parts.push(`${chunkUnder1000(mln)} million`);
  if (ming > 0) parts.push(`${chunkUnder1000(ming)} ming`);
  if (rest > 0) parts.push(chunkUnder1000(rest));

  return `${neg}${parts.join(" ")}`.trim();
}

export function uzbekNumberToWords(raw: number | string): string {
  const s = String(raw).replace(/[\s\u00A0\u202F]/g, "").replace(/,/g, ".");
  const num = Number(s);
  if (!Number.isFinite(num)) return String(raw);

  const neg = num < 0 ? "minus " : "";
  const abs = Math.abs(num);
  const intPart = Math.floor(abs);
  const fracMatch = s.replace("-", "").split(".")[1];
  if (!fracMatch || /^0+$/.test(fracMatch)) {
    return `${neg}${uzbekIntegerToWords(intPart)}`.trim();
  }
  const cleanFrac = fracMatch.replace(/0+$/, "");
  if (cleanFrac === "5") {
    return intPart === 0 ? `${neg}yarim` : `${neg}${uzbekIntegerToWords(intPart)} yarim`;
  }
  if (cleanFrac === "25" && intPart === 0) {
    return `${neg}chorak`;
  }
  const fracNum = Number(cleanFrac);
  if (Number.isFinite(fracNum) && fracNum < 1000) {
    return `${neg}${uzbekIntegerToWords(intPart)} butun ${uzbekIntegerToWords(fracNum)}`.trim();
  }
  return `${neg}${uzbekIntegerToWords(intPart)}`.trim();
}

const UZ_MONTHS = [
  "yanvar",
  "fevral",
  "mart",
  "aprel",
  "may",
  "iyun",
  "iyul",
  "avgust",
  "sentabr",
  "oktabr",
  "noyabr",
  "dekabr",
];

/**
 * Ekrandagi jadval/hisobot matnini jonli, ravon va sof o'zbekcha nutqqa aylantiradi.
 */
export function toUzbekSpokenText(rawText: string): string {
  let txt = String(rawText || "")
    // Emoji va chiziqlarni tozalash
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, " ")
    .replace(/[━─—–_=]+/g, " ")
    .replace(/\r?\n+/g, ". ")
    // Belgilarni o'zbekcha so'zlarga aylantirish
    .replace(/\s*->\s*/g, ", shunda ")
    .replace(/\s*[•·|]\s*/g, ", ")
    .replace(/\s*×\s*(\d+(?:[.,]\d+)?)/g, ", $1 ta ")
    .replace(/\b(\d+(?:[.,]\d+)?)\s*x\b/gi, "$1 ta")
    // Sanalarni (YYYY-MM-DD) o'zbekcha oy nomiga o'girish
    .replace(/\b(20\d{2})-(\d{2})-(\d{2})\b/g, (_, y: string, m: string, d: string) => {
      const mIdx = Number(m) - 1;
      const dayNum = Number(d);
      const monthName = UZ_MONTHS[mIdx] ?? m;
      return `${uzbekIntegerToWords(dayNum)}-${monthName}, ${uzbekIntegerToWords(Number(y))}-yil`;
    })
    // Qadoq kodlari (1k, 3k, 5k, 10k)
    .replace(/\b(\d+)k\b/gi, (_, d: string) => `${uzbekIntegerToWords(Number(d))} kaa`)
    // Foizlar (+15%, -10%)
    .replace(/([+-]?)(\d+(?:[.,]\d+)?)\s*%/g, (_, sign: string, n: string) => {
      const pref = sign === "+" ? "plyus " : sign === "-" ? "minus " : "";
      return `${pref}${uzbekNumberToWords(n)} foiz`;
    })
    // Birliklar va qisqartmalar
    .replace(/\bkg\b/gi, "kilogramm")
    .replace(/\bkm\b/gi, "kilometr")
    .replace(/\bmln\b/gi, "million")
    .replace(/\bmlrd\b/gi, "milliard")
    .replace(/\bVIP\b/g, "vi ay pi")
    .replace(/\bAI\b/g, "sun'iy intellekt")
    .replace(/\bSMS\b/gi, "es em es")
    .replace(/\bGPS\b/gi, "ji pi es")
    .replace(/\bBot:/gi, "Telegram botda:");

  // Bo'shliq bilan ajratilgan katta pullar va barcha sonlarni so'zga o'girish (masalan "25 028 000" yoki "305,000" yoki "2.5")
  txt = txt.replace(/(^|[^\w])(-?\d{1,3}(?:[\s\u00A0]\d{3})+(?:[.,]\d+)?|-?\d+(?:,\d{3})+(?:\.\d+)?|-?\d+(?:[.,]\d+)?)(?=[^\w]|$)/g, (_, pre: string, numTok: string) => {
    const cleanNum = numTok.replace(/[\s\u00A0]/g, "").replace(/,(?=\d{3}\b)/g, "");
    const words = uzbekNumberToWords(cleanNum);
    return `${pre}${words}`;
  });

  // Takroriy vergul/nuqta va bo'shliqlarni tartiblash
  return txt
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/\s*\.\s*\.+/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}
