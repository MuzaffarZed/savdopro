/**
 * SavdoPro 100% Offline Savdo AI Engine
 * Zero external API, zero hallucination on money math, ~0 KB model overhead.
 * Works identically inside Android APK offline & Desktop Web:
 * 1) Uzbek Latin/Cyrillic fuzzy matcher + duplicate customer detector (`Abdulajon` vs `Abdullajon`)
 * 2) Uzbek natural-language Trade Command parser (Sales, Expenses, Debt Payments)
 * 3) Order cadence, tomorrow stock forecast, anomaly detector, and instant local Q&A
 * Dasturchi: MuzaffarZed
 */

import { dayBoundsMs, roundMoney, roundQty } from "./accounting";
import { fmtMoney, getProductUnit, localDateISO } from "./format";
import {
  type LocalCustomer,
  type LocalExpense,
  type LocalPayment,
  type LocalProduct,
  type LocalReturn,
  type LocalSale,
  type LocalTelegramOrder,
} from "./local-db";
import { normalizePhone, toLatin } from "./search-utils";
import {
  applyUzbekLexiconRepair,
  stemUzbekTradeWord,
  UNIT_SYNONYM_MAP,
  UZBEK_EXTENDED_WORD_NUMBERS,
} from "./uzbek-lexicon";
import {
  buildAgentTrace,
  classifyUzbekWithMiniAi,
  type AgentTraceStep,
  type MiniAiPrediction,
} from "./offline-agent-engine";

export function normalizeFuzzyText(raw: string): string {
  return toLatin(raw || "")
    .toLowerCase()
    .replace(/[‘’`ʻʼ']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function stripProductCaseSuffix(word: string): string {
  return stemUzbekTradeWord(word);
}

/**
 * Google Voice / Samsung STT, sheva va turlicha yozilgan o'zbekcha + ruscha mahsulot nomlarini
 * kengaytirilgan savdo lug'ati orqali yagona kanonik ko'rinishga keltiradi.
 */
export function repairUzbekSttText(raw: string): string {
  return applyUzbekLexiconRepair(raw);
}

export function extractNumericCodes(text: string): string[] {
  const repaired = repairUzbekSttText(text);
  const matches = repaired.match(/\b(?:d[1-9]|\d+(?:k|ml|l|g|kg|gr|talik)?)\b/gi);
  return matches ? matches.map((m) => m.toLowerCase()) : [];
}

/**
 * Raqamli kodning sof son qiymatini qaytaradi: "1k", "1kg", "1 kilo", "1" -> "1",
 * "10k" -> "10", "d1" -> "d1". Shunda "1kg paket" bilan "1k paket" 100% mos tushadi!
 */
function extractCanonicalProductNums(text: string): string[] {
  const codes = extractNumericCodes(text);
  return codes.map((c) => {
    if (/^d[1-9]$/.test(c)) return c;
    const m = c.match(/^(\d+)/);
    return m ? m[1] : c;
  });
}

export function scoreProductSimilarity(query: string, prodName: string): number {
  const qRep = repairUzbekSttText(query);
  const tRep = repairUzbekSttText(prodName);

  // So'zlardagi o'zbekcha kelishik qo'shimchalarini tozalab token-bag yaratish ("Paket 1 kg" == "1k paket")
  const normToks = (s: string) =>
    normalizeFuzzyText(s)
      .split(" ")
      .filter((w) => w.length >= 1)
      .map((w) => {
        const st = stripProductCaseSuffix(w);
        const cm = st.match(/^(\d+)(?:k|kg|g|gr|ml|l)?$/);
        return cm ? cm[1] : st;
      });

  const qNormClean = normToks(qRep).join(" ");
  const tNormClean = normToks(tRep).join(" ");
  let base = Math.max(scoreTextSimilarity(qRep, tRep), scoreTextSimilarity(qNormClean, tNormClean));

  // Token-bag (tartib ahamiyatsiz) ustama bali
  const qBag = new Set(normToks(qRep).filter((w) => w.length >= 1 && !/^(ta|dona|pachka|kg|kilo|kilogramm|va|bilan|uchun)$/.test(w)));
  const tBag = normToks(tRep).filter((w) => w.length >= 1);
  if (qBag.size > 0 && tBag.length > 0) {
    let hit = 0;
    for (const qt of qBag) {
      if (tBag.includes(qt)) {
        hit += 1;
      } else if (qt.length >= 3 && tBag.some((tt) => tt.includes(qt) || qt.includes(tt) || (tt.length >= 4 && levenshteinDistance(qt, tt) <= 1))) {
        hit += 0.85;
      }
    }
    const bagScore = hit / Math.max(qBag.size, tBag.length);
    const recallScore = hit / Math.max(1, tBag.length);
    base = Math.max(base, bagScore * 0.98, recallScore * 0.92);
  }

  // Raqamli kod tekshiruvi: endi "1" === "1k" === "1kg", lekin "1" !== "10" / "3" / "5"
  const qNums = extractCanonicalProductNums(qRep);
  const tNums = extractCanonicalProductNums(tRep);
  if (qNums.length > 0 && tNums.length > 0) {
    const exactHit = qNums.some((qn) => tNums.includes(qn));
    if (exactHit) {
      base = Math.min(1, base + 0.16);
    } else {
      base = Math.max(0, base - 0.52);
    }
  }
  return base;
}

/**
 * Bazadagi istalgan mahsulot nomi uchun AI avtomatik tushunadigan sinonimlar ro'yxatini qaytaradi
 * (masalan: "1k paket" -> ["1kg paket", "bir kilolik paket", "bir kirali paket", "paket 1 kg"]).
 */
export function buildAutoProductKeywords(prodName: string): string[] {
  const repaired = repairUzbekSttText(prodName);
  const nums = extractCanonicalProductNums(repaired);
  const out = new Set<string>([prodName.toLowerCase().trim()]);
  if (nums.length === 1 && /^\d+$/.test(nums[0])) {
    const n = nums[0];
    if (repaired.includes("paket")) {
      out.add(`${n}k paket`);
      out.add(`${n} kg paket`);
      out.add(`paket ${n} kg`);
      out.add(`${n} kilolik`);
    } else {
      out.add(`${n}kg`);
      out.add(`${n} talik`);
    }
  } else if (nums.length === 1 && /^d[1-9]$/.test(nums[0])) {
    const d = nums[0];
    out.add(d);
    out.add(`de ${d.slice(1)}`);
  }
  return Array.from(out).slice(0, 4);
}

const AI_ALIASES_STORAGE_KEY = "savdopro_ai_aliases_v1";

export interface AiProductAlias {
  alias: string;
  productId: string;
  productName: string;
}

export function loadAiProductAliases(): AiProductAlias[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(AI_ALIASES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAiProductAlias(alias: string, product: Pick<LocalProduct, "id" | "name">): AiProductAlias[] {
  const clean = normalizeFuzzyText(alias);
  const cur = loadAiProductAliases().filter((a) => normalizeFuzzyText(a.alias) !== clean);
  if (clean.length >= 2) {
    cur.unshift({ alias: alias.trim(), productId: product.id, productName: product.name });
  }
  try {
    if (typeof window !== "undefined") localStorage.setItem(AI_ALIASES_STORAGE_KEY, JSON.stringify(cur.slice(0, 60)));
  } catch {}
  return cur;
}

export function deleteAiProductAlias(alias: string): AiProductAlias[] {
  const clean = normalizeFuzzyText(alias);
  const cur = loadAiProductAliases().filter((a) => normalizeFuzzyText(a.alias) !== clean);
  try {
    if (typeof window !== "undefined") localStorage.setItem(AI_ALIASES_STORAGE_KEY, JSON.stringify(cur));
  } catch {}
  return cur;
}

/**
 * Boshqa telefondan olingan sinonim lug'atini joriy mahsulotlarga moslab qo'shadi
 * (productId har xil bo'lsa ham, mahsulot nomi bo'yicha avtomatik bog'laydi!).
 */
export function mergeAiProductAliases(
  incoming: Array<{ alias: string; productId?: string; productName: string }>,
  localProducts: LocalProduct[]
): { aliases: AiProductAlias[]; added: number } {
  const cur = loadAiProductAliases();
  const existingKeys = new Set(cur.map((a) => normalizeFuzzyText(a.alias)));
  const activeProds = localProducts.filter((p) => !p.deleted_at);
  let added = 0;

  for (const item of incoming) {
    const cleanAlias = normalizeFuzzyText(item.alias || "");
    if (cleanAlias.length < 2 || existingKeys.has(cleanAlias)) continue;
    let targetProd =
      (item.productId && activeProds.find((p) => p.id === item.productId)) ||
      activeProds.find((p) => normalizeFuzzyText(p.name) === normalizeFuzzyText(item.productName));
    if (!targetProd && activeProds.length > 0) {
      let bestScore = 0;
      for (const p of activeProds) {
        const sc = scoreProductSimilarity(item.productName, p.name);
        if (sc > bestScore && sc >= 0.72) {
          bestScore = sc;
          targetProd = p;
        }
      }
    }
    if (!targetProd) continue;
    existingKeys.add(cleanAlias);
    cur.unshift({ alias: item.alias.trim(), productId: targetProd.id, productName: targetProd.name });
    added += 1;
  }
  const sliced = cur.slice(0, 60);
  try {
    if (typeof window !== "undefined") localStorage.setItem(AI_ALIASES_STORAGE_KEY, JSON.stringify(sliced));
  } catch {}
  return { aliases: sliced, added };
}

export function scoreTextSimilarity(query: string, target: string): number {
  const q = normalizeFuzzyText(query);
  const t = normalizeFuzzyText(target);
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.includes(q) || q.includes(t)) {
    const ratio = Math.min(q.length, t.length) / Math.max(q.length, t.length);
    return 0.72 + ratio * 0.25;
  }
  const dist = levenshteinDistance(q, t);
  const maxLen = Math.max(q.length, t.length);
  const charSim = maxLen > 0 ? 1 - dist / maxLen : 0;

  // Token overlap bonus for multi-word names like "Shukurali aka sitafor"
  const qTokens = q.split(" ").filter((w) => w.length >= 2);
  const tTokens = t.split(" ").filter((w) => w.length >= 2);
  if (qTokens.length > 0 && tTokens.length > 0) {
    let matched = 0;
    for (const qt of qTokens) {
      let best = 0;
      for (const tt of tTokens) {
        if (tt === qt) best = 1;
        else if (tt.includes(qt) || qt.includes(tt)) best = Math.max(best, 0.85);
        else {
          const td = levenshteinDistance(qt, tt);
          const tl = Math.max(qt.length, tt.length);
          if (tl >= 4 && td <= 1) best = Math.max(best, 0.82);
        }
      }
      matched += best;
    }
    const tokScore = matched / Math.max(qTokens.length, 1);
    return Math.max(charSim, tokScore * 0.94);
  }
  return charSim;
}

export interface SimilarCustomerMatch {
  customer: LocalCustomer;
  reason: "phone" | "exact_name" | "similar_name";
  score: number;
}

export function findSimilarCustomers(
  nameInput: string,
  phoneInput: string | null | undefined,
  customers: LocalCustomer[],
  excludeId?: string
): SimilarCustomerMatch[] {
  const normName = normalizeFuzzyText(nameInput);
  const normPhone = normalizePhone(phoneInput || "");
  const phoneTail = normPhone.length >= 7 ? normPhone.slice(-9) : "";
  if (normName.length < 3 && phoneTail.length < 7) return [];

  const matches: SimilarCustomerMatch[] = [];
  for (const c of customers) {
    if (c.deleted_at || (excludeId && c.id === excludeId)) continue;
    const cPhone = normalizePhone(c.phone || "");
    const cPhoneTail = cPhone.length >= 7 ? cPhone.slice(-9) : "";
    if (phoneTail && cPhoneTail && phoneTail === cPhoneTail) {
      matches.push({ customer: c, reason: "phone", score: 1 });
      continue;
    }
    if (normName.length >= 3) {
      const cNorm = normalizeFuzzyText(c.name);
      if (cNorm === normName) {
        matches.push({ customer: c, reason: "exact_name", score: 0.99 });
        continue;
      }
      const dist = levenshteinDistance(normName, cNorm);
      const sim = scoreTextSimilarity(normName, c.name);
      if ((normName.length >= 5 && dist <= 2) || sim >= 0.78) {
        matches.push({ customer: c, reason: "similar_name", score: sim });
      }
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 4);
}

// ==================== UZBEK NLP TRADE COMMAND PARSER ====================

export type ParsedTradeCommandMeta = {
  aiPrediction?: MiniAiPrediction;
  agentTrace?: AgentTraceStep[];
};

export type ParsedTradeCommand =
  | ({
      kind: "sale";
      rawText: string;
      customer: LocalCustomer | null;
      customerQuery: string | null;
      items: Array<{ product: LocalProduct; quantity: number; unitPrice: number; unit?: string | null; isVipPrice?: boolean }>;
      paymentMode: "cash" | "click" | "debt" | "partial";
      paidAmount: number | null;
      discountAmount?: number;
      repeatSourceLabel?: string | null;
      totalEstimated: number;
      warnings: string[];
      suggestedProducts?: Array<{ product: LocalProduct; score: number }>;
      detectedQuantities?: Array<{ quantity: number; unit: string | null }>;
    } & ParsedTradeCommandMeta)
  | ({
      kind: "expense";
      rawText: string;
      scope: "company" | "personal";
      category: string;
      amount: number;
      note: string;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "payment";
      rawText: string;
      customer: LocalCustomer | null;
      customerQuery: string | null;
      amount: number;
      method: "cash" | "click";
      note: string;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "promise";
      rawText: string;
      customer: LocalCustomer | null;
      promiseDateIso: string;
      daysLabel: string;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "remind";
      rawText: string;
      customer: LocalCustomer | null;
      channel: "auto" | "telegram" | "sms";
      messageText: string;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "price_update";
      rawText: string;
      product: LocalProduct | null;
      newPrice: number;
      isKgPrice: boolean;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "stock_in";
      rawText: string;
      items: Array<{ product: LocalProduct; quantity: number; unit: string }>;
      note: string;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "return";
      rawText: string;
      customer: LocalCustomer | null;
      items: Array<{ product: LocalProduct; quantity: number; unitPrice: number; unit: string }>;
      refundMethod: "debt_reduce" | "cash_refund";
      totalEstimated: number;
      warnings: string[];
    } & ParsedTradeCommandMeta)
  | ({
      kind: "unknown";
      rawText: string;
      hint: string;
    } & ParsedTradeCommandMeta);

function stripUzbekCaseSuffix(word: string): string {
  return word.replace(/(lardan|dan|ga|ka|qa|ni|ning|da|ta)$/i, "");
}

function parseUzbekNumberToken(numRaw: string, unitWord?: string): number {
  const num = Number(numRaw.replace(/[\s,_]/g, ""));
  if (!Number.isFinite(num)) return 0;
  const u = (unitWord || "").toLowerCase();
  if (/^(mln|million|mln\.)$/.test(u)) return roundMoney(num * 1_000_000);
  if (/^(ming|m|k)$/.test(u)) return roundMoney(num * 1_000);
  return num;
}

const UZBEK_WORD_NUMBERS: Record<string, number> = UZBEK_EXTENDED_WORD_NUMBERS;
const UZBEK_WORD_NUM_REGEX = new RegExp(
  `\\b(${Object.keys(UZBEK_EXTENDED_WORD_NUMBERS)
    .filter((k) => k.length >= 3)
    .sort((a, b) => b.length - a.length)
    .join("|")})\\b`,
  "gi"
);

function preprocessUzbekSpokenNumbers(latinText: string): string {
  let out = latinText
    .replace(/\b(on|o'n)\s+(bir|ikki|uch|tort|besh|olti|yetti|sakkiz|toqqiz)(?:ta)?\b/gi, (_, _t, d: string) => {
      const n = 10 + (UZBEK_WORD_NUMBERS[d.toLowerCase()] ?? 0);
      return String(n);
    })
    .replace(/\b(yigirma|ottiz|qirq|ellik|oltmish|yetmish|sakson|toqson)\s+(bir|ikki|uch|tort|besh|olti|yetti|sakkiz|toqqiz)(?:ta)?\b/gi, (_, tens: string, d: string) => {
      const tVal = UZBEK_WORD_NUMBERS[tens.toLowerCase()] ?? 0;
      const dVal = UZBEK_WORD_NUMBERS[d.toLowerCase()] ?? 0;
      return String(tVal + dVal);
    });

  // Extended word numbers (Uzbek literary + dialect + Russian translit)
  out = out.replace(UZBEK_WORD_NUM_REGEX, (tok) => String(UZBEK_WORD_NUMBERS[tok.toLowerCase()] ?? tok));

  // Fractional phrases: "2 yarim" / "2u yarim" -> "2.5", standalone "yarim" -> "0.5", "chorak" -> "0.25"
  out = out
    .replace(/(\d+)\s*(?:u\s+)?yarim\b/gi, (_, n: string) => `${Number(n) + 0.5}`)
    .replace(/\byarim\b/gi, "0.5")
    .replace(/\bchorak\b/gi, "0.25");

  return out;
}

export function parseUzbekTradeCommand(
  inputText: string,
  customers: LocalCustomer[],
  products: LocalProduct[],
  priceOverrides?: Map<string, number>,
  opts?: {
    customerPriceMap?: Map<string, number>;
    recentSales?: LocalSale[];
  }
): ParsedTradeCommand {
  const rawText = (inputText || "").trim();
  const baseLatin = toLatin(rawText).toLowerCase().replace(/[‘’`ʻʼ']/g, "").trim();
  const latin = repairUzbekSttText(preprocessUzbekSpokenNumbers(baseLatin));
  if (!latin) {
    return {
      kind: "unknown",
      rawText,
      hint: "Masalan: \"Abdulajonga 5 ta 1k paket, 2 ta bedana qarzga\" yoki \"Benzin 50 ming rasxod\"",
    };
  }
  const aiPrediction = classifyUzbekWithMiniAi(rawText);
  const attachMeta = <T extends ParsedTradeCommand>(cmd: T): T => {
    const custName = "customer" in cmd ? cmd.customer?.name : null;
    const itemCount = "items" in cmd ? cmd.items.length : undefined;
    const warningsCount = "warnings" in cmd ? cmd.warnings.length : 0;
    return {
      ...cmd,
      aiPrediction,
      agentTrace: buildAgentTrace({
        rawText,
        repairedText: latin,
        prediction: aiPrediction,
        customerName: custName,
        itemCount,
        warningsCount,
        mode: cmd.kind,
      }),
    };
  };

  const hasExpenseVerb = /\b(rasxod|xarajat|harajat|benzin|gaz|metan|propan|remont|tamir|ta'mir|abet|obed|ovqat|tushlik|ozim|o'zim|shaxsiy|ishxona|yolkira)\b/i.test(latin);
  const hasItemUnitOrSaleVerb = /\b(\d+(?:[.,]\d+)?\s*(?:ta|dona|pachka|kg|kilogramm|kilo|blok|qop|litr)|sotuv|qarzga|nasiya)\b/i.test(latin);
  const isExpense =
    (hasExpenseVerb || (/\b(moy|choy)\b/i.test(latin) && !hasItemUnitOrSaleVerb)) &&
    !/\b(tovar|paket|tuxum|bedana|rulon|salat|sotuv|qarz to'lov|qarz tolov)\b/i.test(latin);

  // Extract explicit money expression like "50 ming", "1.5 mln", "450000", "400k"
  const moneyMatches: Array<{ value: number; raw: string }> = [];
  const moneyRegex = /(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k|som|so'm)?/gi;
  let m: RegExpExecArray | null;
  while ((m = moneyRegex.exec(latin)) !== null) {
    const val = parseUzbekNumberToken(m[1].replace(",", "."), m[2]);
    if (m[2] && /^(ming|mln|million|k|som|so'm)$/i.test(m[2])) {
      moneyMatches.push({ value: val, raw: m[0] });
    } else if (val >= 1000) {
      moneyMatches.push({ value: val, raw: m[0] });
    }
  }

  if (isExpense) {
    const scope: "company" | "personal" = /\b(ozim|o'zim|shaxsiy|abet|obed|ovqat|tushlik|choy|kofe)\b/i.test(latin)
      ? "personal"
      : "company";
    const amount = moneyMatches[0]?.value ?? 0;
    let category = scope === "personal" ? "Shaxsiy rasxod" : "Ishxona rasxodi";
    if (/benzin|gaz|metan|propan|yoqilg/i.test(latin)) category = "Benzin / Gaz";
    else if (/remont|tamir|moy|zapchast|balon|ustaxona/i.test(latin)) category = "Mashina / Remont";
    else if (/abet|obed|ovqat|tushlik|choy|suv/i.test(latin)) category = "Ovqat / Tushlik";
    else if (/telefon|internet|aloqa/i.test(latin)) category = "Aloqa / Internet";

    return attachMeta({
      kind: "expense",
      rawText,
      scope,
      category,
      amount,
      note: rawText,
      warnings: amount <= 0 ? ["Summa aniqlanmadi (masalan: 50 ming deb yozing)"] : [],
    });
  }

  const isDebtPayment =
    /\b(tolov|to'lov|qarz berdi|qarz to'ladi|qarz toladi|eski qarz|berdi|oldim|tushdi)\b/i.test(latin) &&
    !/\b(\d+(?:[.,]\d+)?\s*(?:ta|dona|pachka|kg|kilogramm|kilo))\b/i.test(latin);

  // Match best customer by scanning n-grams / prefix words
  const tokens = latin.replace(/[,.;:]+/g, " ").split(/\s+/).filter(Boolean);
  let bestCustomer: LocalCustomer | null = null;
  let bestCustScore = 0;
  let matchedCustSpan = "";

  const activeCustomers = customers.filter((c) => !c.deleted_at);
  const scanCustomerWindow = (startIdx: number) => {
    for (let len = 1; len <= Math.min(3, tokens.length - startIdx); len++) {
      const sliceWords = tokens.slice(startIdx, startIdx + len);
      // Never swallow item quantities, units, or money words into the customer name span
      if (sliceWords.some((w) => /^\d/.test(w) || /^(ta|dona|pachka|kg|kilogramm|kilo|sht|blok|va|qarz|qarzga|naqd|click|chegirma|ming|mln)$/i.test(w))) {
        continue;
      }
      const cleanedWords = sliceWords.map((w, idx) =>
        idx === sliceWords.length - 1 ? stripUzbekCaseSuffix(w) : w
      );
      const phrase = cleanedWords.join(" ").trim();
      if (phrase.length < 3 || /^\d+$/.test(phrase)) continue;
      for (const c of activeCustomers) {
        const sc = scoreTextSimilarity(phrase, c.name);
        if (sc > bestCustScore && sc >= 0.72) {
          bestCustScore = sc;
          bestCustomer = c;
          matchedCustSpan = sliceWords.join(" ");
        }
      }
    }
  };

  for (let start = 0; start < Math.min(tokens.length, 4); start++) {
    scanCustomerWindow(start);
  }
  if (!bestCustomer && tokens.length > 4) {
    for (let start = Math.max(4, tokens.length - 4); start < tokens.length; start++) {
      scanCustomerWindow(start);
    }
  }

  if (isDebtPayment) {
    const amount = moneyMatches[0]?.value ?? 0;
    const method: "cash" | "click" = /\b(click|karta|kartaga|payme|perevod)\b/i.test(latin) ? "click" : "cash";
    const warnings: string[] = [];
    if (!bestCustomer) warnings.push("Mijoz aniq topilmadi — ro'yxatdan tanlang");
    if (amount <= 0) warnings.push("To'lov summasi topilmadi");
    return attachMeta({
      kind: "payment",
      rawText,
      customer: bestCustomer,
      customerQuery: matchedCustSpan || null,
      amount,
      method,
      note: `Ovoz/Matn buyruq: ${rawText}`,
      warnings,
    });
  }

  // 2a) Qarz va'da sanasi ("Abdulajonga 3 kundan keyin va'da" / "Shukurali ertaga pul beradi")
  const isPromise =
    /\b(vada|va'da|pul beradi|tolaydi|to'laydi|muddat)\b/i.test(latin) &&
    !/\b(\d+(?:[.,]\d+)?\s*(?:ta|dona|pachka|kg|kilogramm|kilo))\b/i.test(latin);
  if (isPromise) {
    let offsetDays = 3;
    let daysLabel = "3 kundan keyin";
    const isoM = rawText.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    let promiseDateIso = localDateISO(new Date(), offsetDays);
    if (isoM) {
      promiseDateIso = isoM[1];
      daysLabel = isoM[1];
    } else if (/\bbugun\b/i.test(latin)) {
      offsetDays = 0;
      daysLabel = "Bugun";
      promiseDateIso = localDateISO(new Date(), 0);
    } else if (/\bertaga\b/i.test(latin)) {
      offsetDays = 1;
      daysLabel = "Ertaga";
      promiseDateIso = localDateISO(new Date(), 1);
    } else if (/\bindinga\b/i.test(latin)) {
      offsetDays = 2;
      daysLabel = "Indinga";
      promiseDateIso = localDateISO(new Date(), 2);
    } else {
      const dMatch = latin.match(/(\d+)\s*kun/);
      if (dMatch) {
        offsetDays = Math.max(1, Math.min(90, Number(dMatch[1])));
        daysLabel = `${offsetDays} kundan keyin`;
        promiseDateIso = localDateISO(new Date(), offsetDays);
      } else if (/\bhafta\b/i.test(latin)) {
        offsetDays = 7;
        daysLabel = "1 haftadan keyin";
        promiseDateIso = localDateISO(new Date(), 7);
      }
    }
    return attachMeta({
      kind: "promise",
      rawText,
      customer: bestCustomer,
      promiseDateIso,
      daysLabel,
      warnings: !bestCustomer ? ["Mijoz aniqlanmadi — kim uchun va'da berilishini yozing"] : [],
    });
  }

  // 2b) Mijozga eslatma / SMS / Telegram ("Abdulajonga qarz eslatma yubor" / "Shukuraliga SMS yoz: ...")
  const isRemind = /\b(eslatma|eslat|sms yoz|sms yubor|telegram yoz|xabar yubor)\b/i.test(latin);
  if (isRemind) {
    const channel: "auto" | "telegram" | "sms" = /\bsms\b/i.test(latin)
      ? "sms"
      : /\b(telegram|tg|bot)\b/i.test(latin)
        ? "telegram"
        : "auto";
    const colonIdx = rawText.indexOf(":");
    const customMsg = colonIdx > 0 ? rawText.slice(colonIdx + 1).trim() : "";
    const matchedCust = bestCustomer as LocalCustomer | null;
    const custBal = Number(matchedCust?.balance || 0);
    const defaultMsg = matchedCust
      ? custBal > 0
        ? `Assalomu alaykum, ${matchedCust.name}! Sizdagi joriy qarz qoldig'i ${fmtMoney(custBal)}. Imkoningiz bo'lganda to'lov qilib qo'yishingizni iltimos qilamiz. Rahmat!`
        : `Assalomu alaykum, ${matchedCust.name}! Yangi mahsulotlarimiz bor, buyurtma kerak bo'lsa xabar bering.`
      : "Assalomu alaykum!";
    return attachMeta({
      kind: "remind",
      rawText,
      customer: matchedCust,
      channel,
      messageText: customMsg || defaultMsg,
      warnings: !bestCustomer ? ["Qaysi mijozga xabar yuborish kerakligini yozing"] : [],
    });
  }

  // 2c) Tovar narxini yangilash ("1k paket narxini 52 ming qil" / "1k paket kg narxini 24 ming qil")
  const isPriceUpdate =
    /\b(narx|narxini|narxi|bahosini|bahosi)\b/i.test(latin) &&
    moneyMatches.length > 0 &&
    !/\b(sotuv|qarzga|naqd|ombor|kirim|vozvrat)\b/i.test(latin);
  if (isPriceUpdate) {
    const newPrice = moneyMatches[moneyMatches.length - 1]?.value ?? 0;
    const isKgPrice = /\b(kg|kilo|kilogramm)\b/i.test(latin);
    let targetProd: LocalProduct | null = null;
    let bestPScore = 0;
    const activeP = products.filter((p) => !p.deleted_at);
    for (const p of activeP) {
      const sc = scoreProductSimilarity(latin, p.name);
      if (sc > bestPScore && sc >= 0.45) {
        bestPScore = sc;
        targetProd = p;
      }
    }
    return attachMeta({
      kind: "price_update",
      rawText,
      product: targetProd,
      newPrice,
      isKgPrice,
      warnings: !targetProd ? ["Qaysi mahsulot narxi o'zgarishi topilmadi"] : [],
    });
  }

  // Sale parser: split into clauses or match "<qty> [ta/dona/pachka] <product name>" pairs
  let workStr = latin;
  if (matchedCustSpan) {
    workStr = workStr.replace(matchedCustSpan, " ");
  }
  const hasDebtWord = /\b(qarz|qarzga|nasiya|nasiyaga)\b/i.test(workStr);
  const hasClickWord = /\b(click|karta|kartaga|payme|plastik)\b/i.test(workStr);
  const hasCashWord = /\b(naqd|naqt|naxt)\b/i.test(workStr);

  // Extract explicit paid amount only if "berdi / to'ladi / naqd 200 ming" pattern appears
  let paidAmount: number | null = null;
  const paidMatch = workStr.match(
    /(?:toladi|to'ladi|tolov|berdi|naqd|click|karta)\s*(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?/i
  );
  if (paidMatch) {
    const val = parseUzbekNumberToken(paidMatch[1].replace(",", "."), paidMatch[2]);
    if (val >= 1000) paidAmount = val;
  }

  // Extract discount if explicitly stated ("30 ming chegirma", "chegirma 25000", "10% chegirma")
  let discountAmount = 0;
  let discountPercent = 0;
  const discPctMatch = workStr.match(/(\d+(?:[.,]\d+)?)\s*%\s*chegirma|chegirma\s*(\d+(?:[.,]\d+)?)\s*%/i);
  if (discPctMatch) {
    discountPercent = Math.min(90, Math.max(0, Number((discPctMatch[1] || discPctMatch[2] || "0").replace(",", "."))));
    workStr = workStr.replace(discPctMatch[0], " , ");
  } else {
    const discBefore = workStr.match(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k|som)?\s*(?:chegirma|skidka)/i);
    const discAfter = workStr.match(/(?:chegirma|skidka)\s*(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k|som)?/i);
    const dm = discBefore || discAfter;
    if (dm) {
      discountAmount = roundMoney(parseUzbekNumberToken(dm[1].replace(",", "."), dm[2]));
      workStr = workStr.replace(dm[0], " , ");
    }
  }

  // Parse items by scanning clauses separated by comma / "va" / "<qty> [unit]" markers
  const activeProducts = products.filter((p) => !p.deleted_at);
  const foundItems: Array<{ product: LocalProduct; quantity: number; unitPrice: number; unit: string; isVipPrice?: boolean }> = [];
  const usedLineIndex = new Map<string, number>();

  const normalizeAiUnitToken = (rawUnit: string | undefined, prod: LocalProduct): string => {
    const baseUnit = getProductUnit(prod.name, prod.category, prod.unit);
    const u = (rawUnit || "").toLowerCase();
    const mapped = UNIT_SYNONYM_MAP[u];
    if (mapped) return mapped;
    return baseUnit;
  };

  const resolveAiUnitPrice = (prod: LocalProduct, resolvedUnit: string): { price: number; isVip: boolean } => {
    if (bestCustomer && opts?.customerPriceMap) {
      const custUnitPrice = opts.customerPriceMap.get(`${bestCustomer.id}::${prod.id}::${resolvedUnit}`);
      if (custUnitPrice !== undefined && custUnitPrice > 0) return { price: custUnitPrice, isVip: true };
      const custBasePrice = opts.customerPriceMap.get(`${bestCustomer.id}::${prod.id}`);
      if (custBasePrice !== undefined && custBasePrice > 0 && resolvedUnit !== "kg") {
        return { price: custBasePrice, isVip: true };
      }
    }
    const unitOverride = priceOverrides?.get(`${prod.id}::${resolvedUnit}`);
    if (unitOverride !== undefined && unitOverride > 0) return { price: unitOverride, isVip: true };
    if (resolvedUnit === "kg" && prod.kg_sell_price && prod.kg_sell_price > 0) {
      return { price: prod.kg_sell_price, isVip: false };
    }
    const ov = priceOverrides?.get(prod.id);
    if (ov !== undefined && ov > 0) return { price: ov, isVip: true };
    return { price: prod.sell_price, isVip: false };
  };

  const cleanForItems = workStr
    .replace(/[\r\n;•]+/g, " , ")
    .replace(/\b(qarzga|nasiyaga|qarz|nasiya|naqdga|naqd|clickga|click|karta|toladi|tolov|berdi|chegirma|skidka)\b/gi, " , ")
    .replace(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|som|so'm)\b/gi, " , ")
    .replace(/\s+va\s+(?=\d)/gi, " , ")
    .replace(/(?<![-:×*])\s+(?=\d+(?:[.,]\d+)?\s+(?:ta|dona|pachka|kg|kilogramm|kilo|sht|blok)\s+[a-z0-9]{2,})/gi, " , ");

  const clauses = cleanForItems
    .split(/\s*,\s*/)
    .map((c) => c.replace(/^[\s:;\-•]+/, "").trim())
    .filter(Boolean);

  const savedAliases = loadAiProductAliases();
  const findBestProduct = (rawCandidate: string): LocalProduct | null => {
    const cleanCand = rawCandidate
      .replace(/^(ta|dona|pachka|kg|kilogramm|kilo|va|bilan)\b/gi, "")
      .replace(/[-:×*]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanCand) return null;
    const normCand = normalizeFuzzyText(cleanCand);
    const aliasHit = savedAliases.find((a) => normalizeFuzzyText(a.alias) === normCand);
    if (aliasHit) {
      const p = activeProducts.find((x) => x.id === aliasHit.productId);
      if (p) return p;
    }
    let bestProd: LocalProduct | null = null;
    let bestProdScore = 0;
    for (const p of activeProducts) {
      const sc = scoreProductSimilarity(cleanCand, p.name);
      if (sc > bestProdScore && sc >= 0.52) {
        bestProdScore = sc;
        bestProd = p;
      }
    }
    return bestProd;
  };

  const pushFoundItem = (bestProd: LocalProduct, qty: number, rawUnitStr?: string) => {
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) return;
    const resolvedUnit = normalizeAiUnitToken(rawUnitStr, bestProd);
    const lineKey = `${bestProd.id}::${resolvedUnit}`;
    const existingIdx = usedLineIndex.get(lineKey);
    if (existingIdx !== undefined) {
      foundItems[existingIdx].quantity = roundQty(foundItems[existingIdx].quantity + qty);
    } else {
      const resolvedPrice = resolveAiUnitPrice(bestProd, resolvedUnit);
      usedLineIndex.set(lineKey, foundItems.length);
      foundItems.push({
        product: bestProd,
        quantity: qty,
        unitPrice: resolvedPrice.price,
        unit: resolvedUnit,
        isVipPrice: resolvedPrice.isVip,
      });
    }
  };

  for (const clause of clauses) {
    let rawQtyStr: string | undefined;
    let rawUnitStr: string | undefined;
    let candidateName = "";

    // Pattern A: "<qty> [unit] <product>" (e.g. "5 pachka 1k paket", "2.5 kg 1k paket")
    const mQtyFirst = clause.match(
      /^(\d+(?:[.,]\d+)?)\s*(ta|dona|pachka|kg|kilogramm|kilo|sht|blok|qop|litr|rulon|karobka)?\s+(.+)$/i
    );
    // Pattern B: "<product> <dash/colon> <qty> [unit]" or "<product> <qty> [unit]"
    const mProdDashQty = clause.match(
      /^(.+?)\s*[-:×*]+\s*(\d+(?:[.,]\d+)?)\s*(ta|dona|pachka|kg|kilogramm|kilo|sht|blok|qop|litr|rulon|karobka)?$/i
    );
    const mProdSpaceQty = clause.match(
      /^(.{3,}?)\s+(\d+(?:[.,]\d+)?)\s*(ta|dona|pachka|kg|kilogramm|kilo|sht|blok|qop|litr|rulon|karobka)?$/i
    );

    if (mQtyFirst && !/^\d/.test((mQtyFirst[3] || "").trim())) {
      rawQtyStr = mQtyFirst[1];
      rawUnitStr = mQtyFirst[2];
      candidateName = mQtyFirst[3] || "";
    } else if (mProdDashQty) {
      candidateName = mProdDashQty[1] || "";
      rawQtyStr = mProdDashQty[2];
      rawUnitStr = mProdDashQty[3];
    } else if (mProdSpaceQty) {
      candidateName = mProdSpaceQty[1] || "";
      rawQtyStr = mProdSpaceQty[2];
      rawUnitStr = mProdSpaceQty[3];
    } else {
      continue;
    }

    const qty = roundQty(Number((rawQtyStr || "").replace(",", ".")));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) continue;

    const bestProd = findBestProduct(candidateName);
    if (bestProd) {
      pushFoundItem(bestProd, qty, rawUnitStr);
    }
  }

  // Slot-filling fallback: handles spoken phrases like "abdullajonga bir kirali paketdan beshta besh kilo"
  // -> workStr becomes "1kg paket 5 5 kilo" (1 product + multiple trailing/mixed quantities!)
  let detectedQuantities: Array<{ quantity: number; unit: string | null }> = [];
  if (foundItems.length === 0) {
    const cleanSlot = workStr
      .replace(/\b(qarzga|nasiyaga|qarz|nasiya|naqdga|naqd|clickga|click|karta|toladi|berdi|chegirma|skidka|va|bilan|uchun|ombor|omborga|kirim|vozvrat|qaytar|qaytardi|brak)\b/gi, " ")
      .replace(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|som|so'm)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    // Protect product-size/code tokens like "1kg", "3kg", "10k", "d1", "120talik", "250", "900"
    const codeTokens: string[] = [];
    let strippedForQty = cleanSlot.replace(
      /\b(d[1-9]|\d+(?:kg|k|talik|gr|ml|l))\b/gi,
      (tok) => {
        codeTokens.push(tok);
        return " ";
      }
    );

    const qtyPairs: Array<{ quantity: number; unit: string | null }> = [];
    strippedForQty = strippedForQty.replace(
      /(\d+(?:[.,]\d+)?)\s*(ta|dona|pachka|kg|kilogramm|kilo|sht|blok|qop|litr|rulon|karobka)?\b/gi,
      (_, nStr: string, uStr?: string) => {
        const qVal = roundQty(Number(nStr.replace(",", ".")));
        if (Number.isFinite(qVal) && qVal > 0 && qVal < 10000) {
          qtyPairs.push({ quantity: qVal, unit: uStr ? uStr.toLowerCase() : null });
        }
        return " ";
      }
    );
    detectedQuantities = qtyPairs;

    const prodPhrase = `${codeTokens.join(" ")} ${strippedForQty}`.replace(/\s+/g, " ").trim();
    if (prodPhrase.length >= 2) {
      const slotProd = findBestProduct(prodPhrase);
      if (slotProd) {
        if (qtyPairs.length > 0) {
          for (const qp of qtyPairs) {
            pushFoundItem(slotProd, qp.quantity, qp.unit ?? undefined);
          }
        } else {
          pushFoundItem(slotProd, 1);
        }
      }
    }
  }

  // Repeat-order shortcut: "Abdulajonga kechagidek / oxirgidek / odatdagidek"
  let repeatSourceLabel: string | null = null;
  if (
    foundItems.length === 0 &&
    bestCustomer &&
    /\b(kechagi|kechagidek|oxirgi|oxirgidek|avvalgi|avvalgidek|odatdagi|odatdagidek|takror)\b/i.test(workStr) &&
    opts?.recentSales?.length
  ) {
    const prevSale = opts.recentSales
      .filter((s) => s.customer_id === bestCustomer!.id && s.status === "completed" && !s.deleted_at && s.items.length > 0)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (prevSale) {
      repeatSourceLabel = `Oxirgi xarid (${prevSale.created_at.slice(0, 10)}) asosida`;
      for (const sit of prevSale.items) {
        const prod = activeProducts.find((p) => p.id === sit.product_id);
        if (!prod) continue;
        const resolvedUnit = sit.unit || getProductUnit(prod.name, prod.category, prod.unit);
        const rp = resolveAiUnitPrice(prod, resolvedUnit);
        foundItems.push({
          product: prod,
          quantity: roundQty(sit.quantity),
          unitPrice: rp.price,
          unit: resolvedUnit,
          isVipPrice: rp.isVip,
        });
      }
    }
  }

  // Fallback: if no qty+name matched, match single product names in text with default qty=1
  if (foundItems.length === 0) {
    const isKgHint = /\b(kg|kilogramm|kilo)\b/i.test(workStr);
    for (const p of activeProducts) {
      const pNorm = normalizeFuzzyText(p.name);
      if (pNorm.length >= 3 && normalizeFuzzyText(workStr).includes(pNorm)) {
        const resolvedUnit = isKgHint ? "kg" : getProductUnit(p.name, p.category, p.unit);
        const rp = resolveAiUnitPrice(p, resolvedUnit);
        foundItems.push({
          product: p,
          quantity: 1,
          unitPrice: rp.price,
          unit: resolvedUnit,
          isVipPrice: rp.isVip,
        });
      }
    }
  }

  if (foundItems.length === 0 && !bestCustomer) {
    return attachMeta({
      kind: "unknown",
      rawText,
      hint: "Buyruq tushunilmadi. Namuna: \"Abdulajonga ikkita 1k paket va yarim kg 1k paket qarzga\" yoki \"Abdulajonga oxirgidek\".",
    });
  }

  const rawSubtotal = foundItems.reduce(
    (sum, it) => sum + Math.round(it.quantity * it.unitPrice),
    0
  );
  if (discountPercent > 0 && discountAmount === 0) {
    discountAmount = roundMoney((rawSubtotal * discountPercent) / 100);
  }
  const totalEstimated = Math.max(0, rawSubtotal - Math.min(rawSubtotal, discountAmount));

  // Aqlli qisman to'lov iboralari ("yarmini naqd yarmini qarzga", "0.5 ni naqd")
  if (
    paidAmount === null &&
    totalEstimated > 0 &&
    /\b(?:yarmini|yarmi|0\.5\s*ni|50\s*%)\b/i.test(baseLatin) &&
    hasDebtWord &&
    (hasCashWord || hasClickWord)
  ) {
    paidAmount = roundMoney(totalEstimated / 2);
  }

  let paymentMode: "cash" | "click" | "debt" | "partial" = "cash";
  if (paidAmount !== null && paidAmount < totalEstimated) paymentMode = "partial";
  else if (hasDebtWord && !hasCashWord && !hasClickWord) paymentMode = "debt";
  else if (hasClickWord) paymentMode = "click";

  // 2d) Omborga kirim ("Omborga 20 pachka 1k paket kirim")
  if (/\b(ombor|omborga|kirim|prixod|prihod|yuk keldi)\b/i.test(latin) && foundItems.length > 0) {
    return attachMeta({
      kind: "stock_in",
      rawText,
      items: foundItems.map((it) => ({
        product: it.product,
        quantity: it.quantity,
        unit: it.unit || getProductUnit(it.product.name, it.product.category, it.product.unit),
      })),
      note: rawText,
      warnings: [],
    });
  }

  // 2e) Qaytarish / Vozvrat ("Abdulajondan 2 pachka 1k paket vozvrat")
  if (/\b(vozvrat|qaytar|qaytardi|qaytarish|brak)\b/i.test(latin) && foundItems.length > 0) {
    const refundMethod: "debt_reduce" | "cash_refund" = hasCashWord ? "cash_refund" : "debt_reduce";
    const warnings: string[] = [];
    if (!bestCustomer) warnings.push("Vozvrat uchun mijoz ko'rsatilmadi");
    return attachMeta({
      kind: "return",
      rawText,
      customer: bestCustomer,
      items: foundItems.map((it) => ({
        product: it.product,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        unit: it.unit || getProductUnit(it.product.name, it.product.category, it.product.unit),
      })),
      refundMethod,
      totalEstimated,
      warnings,
    });
  }

  const warnings: string[] = [];
  if (!bestCustomer) warnings.push("Mijoz ko'rsatilmadi yoki bazadan topilmadi");
  if (foundItems.length === 0) warnings.push("Mahsulotlar nomi bazadan topilmadi — pastdan yaqin nomni tanlang");

  // Nazorat agenti: sotuvni saqlashdan OLDIN qarz limiti, va'da muddati, chegirma va zaxira nazorati!
  const matchedSaleCust = bestCustomer as LocalCustomer | null;
  const estPaid = paymentMode === "debt" ? 0 : paidAmount !== null ? Math.min(paidAmount, totalEstimated) : totalEstimated;
  const estNewDebt = Math.max(0, totalEstimated - estPaid);
  if (matchedSaleCust && estNewDebt > 0) {
    const curBal = Number(matchedSaleCust.balance || 0);
    const limit = Number(matchedSaleCust.credit_limit || 0);
    if (limit > 0 && curBal + estNewDebt > limit) {
      warnings.push(
        `Qarz limiti oshib ketadi! (${fmtMoney(curBal + estNewDebt)} > limit ${fmtMoney(limit)})`
      );
    }
    const todayIso = localDateISO();
    if (matchedSaleCust.debt_promise_date && matchedSaleCust.debt_promise_date <= todayIso && curBal > 0) {
      warnings.push(
        `${matchedSaleCust.name} ning to'lov va'da sanasi (${matchedSaleCust.debt_promise_date}) o'tgan — yana ${fmtMoney(estNewDebt)} qarz qo'shilmoqda!`
      );
    }
  }
  if (discountAmount > 0 && rawSubtotal > 0 && discountAmount > rawSubtotal * 0.2) {
    warnings.push(
      `Katta chegirma: ${Math.round((discountAmount / rawSubtotal) * 100)}% (${fmtMoney(discountAmount)}) — tekshirib oling`
    );
  }
  for (const it of foundItems) {
    const stk = Number(it.product.stock_qty || 0);
    const baseUnit = getProductUnit(it.product.name, it.product.category, it.product.unit);
    if (stk > 0 && it.unit === baseUnit && it.quantity > stk) {
      warnings.push(`Omborda "${it.product.name}" faqat ${stk} ${baseUnit} bor (so'ralgan: ${it.quantity})`);
    }
  }

  const suggestedProducts =
    foundItems.length === 0
      ? activeProducts
          .map((product) => ({ product, score: scoreProductSimilarity(workStr, product.name) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, 4)
      : undefined;

  return attachMeta({
    kind: "sale",
    rawText,
    customer: bestCustomer,
    customerQuery: matchedCustSpan || null,
    items: foundItems,
    paymentMode,
    paidAmount: paymentMode === "debt" ? 0 : paidAmount,
    discountAmount: discountAmount > 0 ? discountAmount : undefined,
    repeatSourceLabel,
    totalEstimated,
    warnings,
    suggestedProducts,
    detectedQuantities: detectedQuantities.length > 0 ? detectedQuantities : undefined,
  });
}

// ==================== POS ANOMALY GUARD ====================

export interface PosAnomalyWarning {
  severity: "warning" | "danger";
  code: "price_drop" | "duplicate_sale" | "credit_limit";
  message: string;
}

export function detectPosOrderAnomalies(params: {
  customer: LocalCustomer | null;
  cartItems: Array<{ product: Pick<LocalProduct, "id" | "name" | "sell_price">; quantity: number; unit_price: number; unit?: string }>;
  totalSale: number;
  remainingDebt: number;
  recentSales: LocalSale[];
  customerPrices?: Record<string, number>;
}): PosAnomalyWarning[] {
  const warnings: PosAnomalyWarning[] = [];

  for (const item of params.cartItems) {
    const base = Number(item.product.sell_price || 0);
    const unitKey = item.unit ? `${item.product.id}::${item.unit}` : "";
    const custExpected =
      (unitKey && params.customerPrices?.[unitKey]) ||
      (item.unit !== "kg" ? params.customerPrices?.[item.product.id] : undefined) ||
      0;
    if (custExpected >= 2000 && item.unit_price > 0 && item.unit_price < custExpected * 0.65) {
      warnings.push({
        severity: "danger",
        code: "price_drop",
        message: `${params.customer?.name || "Mijoz"} uchun "${item.product.name}" odatiy narxi ${fmtMoney(custExpected)} edi, hozir ${fmtMoney(item.unit_price)} urildi!`,
      });
    } else if (base >= 2000 && item.unit_price > 0 && item.unit_price < base * 0.5) {
      warnings.push({
        severity: "danger",
        code: "price_drop",
        message: `"${item.product.name}" narxi (${fmtMoney(item.unit_price)}) odatiy narxdan (${fmtMoney(base)}) 2x+ arzon urildi — nol tushib qolmadimi?`,
      });
    }
  }

  if (params.customer) {
    const nowMs = Date.now();
    const dup = params.recentSales.find(
      (s) =>
        s.customer_id === params.customer!.id &&
        s.status === "completed" &&
        !s.deleted_at &&
        Math.abs(nowMs - new Date(s.created_at).getTime()) <= 10 * 60_000 &&
        Math.abs(Number(s.total_sale || 0) - params.totalSale) < 1
    );
    if (dup) {
      warnings.push({
        severity: "warning",
        code: "duplicate_sale",
        message: `${params.customer.name} ga oxirgi 10 daqiqada xuddi shunday ${fmtMoney(params.totalSale)} lik sotuv qilingan. Qayta urilmayaptimi?`,
      });
    }
    const limit = Number(params.customer.credit_limit || 0);
    if (limit > 0 && params.remainingDebt > 0 && params.customer.balance + params.remainingDebt > limit) {
      warnings.push({
        severity: "warning",
        code: "credit_limit",
        message: `Qarz (${fmtMoney(params.customer.balance + params.remainingDebt)}) mijoz limitidan (${fmtMoney(limit)}) oshmoqda.`,
      });
    }
  }

  return warnings;
}

// ==================== OFFLINE BUSINESS INTELLIGENCE & FORECAST ====================

export interface ProductForecastItem {
  productId: string;
  productName: string;
  unit: string;
  soldLast7Days: number;
  dailyAvgQty: number;
  recommendedTomorrowQty: number;
  currentStock: number;
  isStockShortage: boolean;
  daysRemaining: number | null;
}

export interface CustomerCadenceAlert {
  customer: LocalCustomer;
  avgIntervalDays: number;
  daysSinceLastBuy: number;
  usualItemsSummary: string;
  isDueToday: boolean;
  isPromiseOverdue: boolean;
}

export interface MorningCoPilotItem {
  key: string;
  productId: string;
  productName: string;
  unit: string;
  tgQty: number;
  forecastQty: number;
  recommendedLoadQty: number;
  currentStock: number;
  shortageQty: number;
  daysRemaining: number | null;
}

export interface CustomerCreditRiskItem {
  customer: LocalCustomer;
  score: number;
  level: "high" | "medium";
  reasons: string[];
  daysSinceLastPay: number | null;
  reminderMessage: string;
}

export interface CustomerSmartSuggestion {
  customerId: string;
  sampleSalesCount: number;
  items: Array<{
    productId: string;
    productName: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    isVipPrice: boolean;
  }>;
  estimatedTotal: number;
  summaryText: string;
  creditRisk: CustomerCreditRiskItem | null;
}

export interface CustomerChurnAlert {
  customer: LocalCustomer;
  avgIntervalDays: number;
  daysSinceLastBuy: number;
  usualItemsSummary: string;
  reengageMessage: string;
}

export interface DeliveryRouteStop {
  customerId: string;
  customerName: string;
  address: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceFromPrevKm: number | null;
  reasons: string[];
  balance: number;
  tgOrderSummary: string | null;
}

export interface DailyAnomalyAlert {
  id: string;
  kind: "debt_spike" | "night_sale";
  severity: "danger" | "warning";
  title: string;
  detail: string;
  time: string;
}

export interface OfflineBusinessInsights {
  todayIso: string;
  todaySalesTotal: number;
  yesterdaySalesTotal: number;
  salesGrowthPct: number | null;
  todayCash: number;
  todayClick: number;
  todayDebtCreated: number;
  todayCompanyExp: number;
  todayPersonalExp: number;
  todayNetCashReady: number;
  topProfitProducts: Array<{ name: string; qty: number; revenue: number; profit: number }>;
  tomorrowForecast: ProductForecastItem[];
  morningLoadPlan: MorningCoPilotItem[];
  creditRisks: CustomerCreditRiskItem[];
  coolingCustomers: CustomerChurnAlert[];
  customerAlerts: CustomerCadenceAlert[];
  dailyRouteStops: DeliveryRouteStop[];
  dailyRouteTotalKm: number;
  anomalyAlerts: DailyAnomalyAlert[];
  overduePromiseCount: number;
  lowStockProducts: LocalProduct[];
  pendingTgOrdersCount: number;
  todayTgOrdersCount: number;
  tomorrowTgOrdersCount: number;
  cancelledTgOrdersCount: number;
  scheduledTomorrowSummary: Array<{ productName: string; unit: string; qty: number }>;
  rolledBackSalesCount: number;
}

export function analyzeLocalBusinessOffline(params: {
  products: LocalProduct[];
  customers: LocalCustomer[];
  sales: LocalSale[];
  payments: LocalPayment[];
  expenses: LocalExpense[];
  returns: LocalReturn[];
  telegramOrders?: LocalTelegramOrder[];
}): OfflineBusinessInsights {
  const todayIso = localDateISO();
  const [fromMs, toMs] = dayBoundsMs(todayIso);
  const nowMs = Date.now();
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;

  const activeSales = params.sales.filter((s) => s.status === "completed" && !s.deleted_at);
  const rolledBackSalesCount = params.sales.filter((s) => {
    const isRolled = s.status === "rolled_back" || Boolean(s.deleted_at);
    if (!isRolled) return false;
    const ms = new Date(s.created_at).getTime();
    return ms >= fromMs && ms <= toMs;
  }).length;
  const todaySales = activeSales.filter((s) => {
    const ms = new Date(s.created_at).getTime();
    return ms >= fromMs && ms <= toMs;
  });
  const todayPays = params.payments.filter((p) => {
    if (p.deleted_at) return false;
    const ms = new Date(p.created_at).getTime();
    return ms >= fromMs && ms <= toMs;
  });
  const todayExps = params.expenses.filter((e) => {
    if (e.deleted_at) return false;
    const ms = new Date(e.created_at).getTime();
    return ms >= fromMs && ms <= toMs;
  });
  const todayReturns = params.returns.filter((r) => {
    if (r.deleted_at) return false;
    const ms = new Date(r.created_at).getTime();
    return ms >= fromMs && ms <= toMs;
  });

  const todaySalesTotal = todaySales.reduce((s, x) => s + Number(x.total_sale || 0), 0);
  const yesterdayIso = localDateISO(new Date(Date.now() - 86_400_000));
  const [yFromMs, yToMs] = dayBoundsMs(yesterdayIso);
  const yesterdaySalesTotal = activeSales
    .filter((s) => {
      const ms = new Date(s.created_at).getTime();
      return ms >= yFromMs && ms <= yToMs;
    })
    .reduce((s, x) => s + Number(x.total_sale || 0), 0);
  const salesGrowthPct =
    yesterdaySalesTotal > 0
      ? Math.round(((todaySalesTotal - yesterdaySalesTotal) / yesterdaySalesTotal) * 100)
      : null;
  const todayCash = todayPays.filter((p) => p.method === "cash").reduce((s, p) => s + Number(p.amount || 0), 0);
  const todayClick = todayPays.filter((p) => p.method === "click").reduce((s, p) => s + Number(p.amount || 0), 0);
  const todayDebtCreated = todaySales.reduce((s, x) => s + Number(x.remaining_debt || 0), 0);
  const todayCompanyExp = todayExps.filter((e) => e.scope === "company").reduce((s, e) => s + Number(e.amount || 0), 0);
  const todayPersonalExp = todayExps.filter((e) => e.scope === "personal").reduce((s, e) => s + Number(e.amount || 0), 0);
  const cashRefunds = todayReturns
    .filter((r) => r.refund_method === "cash_refund")
    .reduce((s, r) => s + Number(r.total_return || 0), 0);
  const todayNetCashReady = todayCash - todayCompanyExp - todayPersonalExp - cashRefunds;

  // 7-day product velocity + tomorrow demand forecast
  const activeProducts = params.products.filter((p) => !p.deleted_at);
  const prodById = new Map(activeProducts.map((p) => [p.id, p]));
  const sales7d = activeSales.filter((s) => new Date(s.created_at).getTime() >= sevenDaysAgoMs);

  const velMap = new Map<string, { name: string; unit: string; qty7: number; revenue: number; profit: number }>();
  const activeDaysSet = new Set<string>();
  for (const s of sales7d) {
    activeDaysSet.add(localDateISO(s.created_at));
    for (const it of s.items ?? []) {
      const pid = it.product_id || it.product_name;
      const prod = prodById.get(it.product_id);
      const cur = velMap.get(pid) ?? {
        name: prod?.name || it.product_name,
        unit: prod?.unit || it.unit || "dona",
        qty7: 0,
        revenue: 0,
        profit: 0,
      };
      const qty = Number(it.quantity || 0);
      const rev = Number(it.total_price || 0);
      const cost = Number(it.cost_price || prod?.cost_price || 0) * qty;
      cur.qty7 = roundQty(cur.qty7 + qty);
      cur.revenue = roundMoney(cur.revenue + rev);
      cur.profit = roundMoney(cur.profit + (rev - cost));
      velMap.set(pid, cur);
    }
  }

  const denomDays = Math.max(1, activeDaysSet.size);
  const tomorrowForecast: ProductForecastItem[] = Array.from(velMap.entries())
    .map(([pid, info]) => {
      const prod = prodById.get(pid);
      const dailyAvg = roundQty(info.qty7 / denomDays);
      const recommended = Math.max(1, Math.ceil(dailyAvg * 1.15)); // +15% buffer
      const stock = Number(prod?.stock_qty ?? 0);
      const daysRemaining =
        stock > 0 && dailyAvg > 0 ? Math.round((stock / dailyAvg) * 10) / 10 : null;
      return {
        productId: pid,
        productName: info.name,
        unit: info.unit,
        soldLast7Days: info.qty7,
        dailyAvgQty: dailyAvg,
        recommendedTomorrowQty: recommended,
        currentStock: stock,
        isStockShortage: stock > 0 && stock < recommended,
        daysRemaining,
      };
    })
    .sort((a, b) => b.soldLast7Days - a.soldLast7Days)
    .slice(0, 12);

  const topProfitProducts = Array.from(velMap.values())
    .map((v) => ({ name: v.name, qty: v.qty7, revenue: v.revenue, profit: v.profit }))
    .sort((a, b) => b.profit - a.profit)
    .slice(0, 6);

  // Customer cadence + overdue promise detection
  const salesByCust = new Map<string, LocalSale[]>();
  for (const s of activeSales) {
    if (!s.customer_id) continue;
    const arr = salesByCust.get(s.customer_id) ?? [];
    arr.push(s);
    salesByCust.set(s.customer_id, arr);
  }

  const customerAlerts: CustomerCadenceAlert[] = [];
  let overduePromiseCount = 0;

  for (const c of params.customers) {
    if (c.deleted_at) continue;
    const promiseDate = c.debt_promise_date || "";
    const isPromiseOverdue = Boolean(promiseDate && promiseDate <= todayIso && c.balance > 0);
    if (isPromiseOverdue) overduePromiseCount += 1;

    const cSales = (salesByCust.get(c.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (cSales.length < 2 && !isPromiseOverdue) continue;

    const lastMs = cSales[0] ? new Date(cSales[0].created_at).getTime() : 0;
    const daysSinceLastBuy = lastMs > 0 ? Math.floor((nowMs - lastMs) / 86_400_000) : 99;

    let avgIntervalDays = 7;
    if (cSales.length >= 2) {
      const oldestMs = new Date(cSales[Math.min(cSales.length - 1, 5)].created_at).getTime();
      const spanDays = Math.max(1, (lastMs - oldestMs) / 86_400_000);
      avgIntervalDays = Math.max(1, Math.round(spanDays / Math.min(cSales.length - 1, 5)));
    }

    const isDueToday = cSales.length >= 2 && daysSinceLastBuy >= avgIntervalDays && daysSinceLastBuy <= 30;
    if (!isDueToday && !isPromiseOverdue) continue;

    const lastItems = cSales[0]?.items ?? [];
    const usualItemsSummary =
      lastItems
        .slice(0, 3)
        .map((it) => `${it.product_name} × ${it.quantity}`)
        .join(", ") || "—";

    customerAlerts.push({
      customer: c,
      avgIntervalDays,
      daysSinceLastBuy,
      usualItemsSummary,
      isDueToday,
      isPromiseOverdue,
    });
  }

  customerAlerts.sort((a, b) => {
    if (a.isPromiseOverdue !== b.isPromiseOverdue) return a.isPromiseOverdue ? -1 : 1;
    return b.customer.balance - a.customer.balance;
  });

  // Churn / Cooling customers detector (regular clients whose cadence slipped 2x+)
  const coolingCustomers: CustomerChurnAlert[] = [];
  for (const c of params.customers) {
    if (c.deleted_at) continue;
    const cSales = (salesByCust.get(c.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (cSales.length < 2) continue;
    const lastMs = cSales[0] ? new Date(cSales[0].created_at).getTime() : 0;
    const daysSinceLastBuy = lastMs > 0 ? Math.floor((nowMs - lastMs) / 86_400_000) : 0;
    const oldestMs = new Date(cSales[Math.min(cSales.length - 1, 5)].created_at).getTime();
    const spanDays = Math.max(1, (lastMs - oldestMs) / 86_400_000);
    const avgIntervalDays = Math.max(1, Math.round(spanDays / Math.min(cSales.length - 1, 5)));
    if (avgIntervalDays <= 16 && daysSinceLastBuy >= Math.max(avgIntervalDays * 2, 12) && daysSinceLastBuy <= 90) {
      const lastItems = cSales[0]?.items ?? [];
      const usualItemsSummary =
        lastItems.slice(0, 3).map((it) => `${it.product_name} × ${it.quantity}`).join(", ") || "—";
      const reengageMessage = `Assalomu alaykum, ${c.name}! ${daysSinceLastBuy} kundan beri zakaz bo'lmadi, yangi mahsulotlar keldi — buyurtma kerak bo'lsa yozib yuboring.`;
      coolingCustomers.push({
        customer: c,
        avgIntervalDays,
        daysSinceLastBuy,
        usualItemsSummary,
        reengageMessage,
      });
    }
  }
  coolingCustomers.sort((a, b) => b.daysSinceLastBuy - a.daysSinceLastBuy);

  const lowStockProducts = activeProducts
    .filter((p) => p.stock_qty > 0 && p.stock_qty <= 10)
    .sort((a, b) => a.stock_qty - b.stock_qty)
    .slice(0, 8);

  const tgList = params.telegramOrders ?? [];
  const tomorrowIso = localDateISO(new Date(Date.now() + 86_400_000));
  const pendingTg = tgList.filter((o) => o.status === "pending");
  const pendingTgOrdersCount = pendingTg.length;
  const todayTgOrdersCount = pendingTg.filter((o) => (o.delivery_date || todayIso) <= todayIso).length;
  const tomorrowTgOrders = pendingTg.filter((o) => o.delivery_date === tomorrowIso);
  const tomorrowTgOrdersCount = tomorrowTgOrders.length;
  const cancelledTgOrdersCount = tgList.filter((o) => o.status === "cancelled").length;

  const schedMap = new Map<string, { productName: string; unit: string; qty: number }>();
  for (const ord of tomorrowTgOrders) {
    for (const it of ord.items ?? []) {
      const k = `${it.product_id}::${it.unit || "dona"}`;
      const prev = schedMap.get(k) ?? { productName: it.product_name, unit: it.unit || "dona", qty: 0 };
      prev.qty = roundQty(prev.qty + Number(it.quantity || 0));
      schedMap.set(k, prev);
    }
  }
  const scheduledTomorrowSummary = Array.from(schedMap.values()).sort((a, b) => b.qty - a.qty);

  // Unified Morning Co-Pilot load plan: combines today+tomorrow firm Telegram orders + 7d velocity forecast
  const forecastByProd = new Map(tomorrowForecast.map((f) => [f.productId, f]));
  const loadMap = new Map<string, MorningCoPilotItem>();
  for (const ord of pendingTg) {
    const dDate = ord.delivery_date || todayIso;
    if (dDate > tomorrowIso) continue;
    for (const it of ord.items ?? []) {
      const unit = it.unit || prodById.get(it.product_id)?.unit || "dona";
      const key = `${it.product_id}::${unit}`;
      const stock = Number(prodById.get(it.product_id)?.stock_qty ?? 0);
      const fMatch = forecastByProd.get(it.product_id);
      const cur = loadMap.get(key) ?? {
        key,
        productId: it.product_id,
        productName: it.product_name,
        unit,
        tgQty: 0,
        forecastQty: 0,
        recommendedLoadQty: 0,
        currentStock: stock,
        shortageQty: 0,
        daysRemaining: fMatch?.daysRemaining ?? null,
      };
      cur.tgQty = roundQty(cur.tgQty + Number(it.quantity || 0));
      loadMap.set(key, cur);
    }
  }
  for (const f of tomorrowForecast) {
    const key = `${f.productId}::${f.unit}`;
    const cur = loadMap.get(key) ?? {
      key,
      productId: f.productId,
      productName: f.productName,
      unit: f.unit,
      tgQty: 0,
      forecastQty: 0,
      recommendedLoadQty: 0,
      currentStock: f.currentStock,
      shortageQty: 0,
      daysRemaining: f.daysRemaining,
    };
    cur.forecastQty = f.recommendedTomorrowQty;
    if (cur.daysRemaining === null) cur.daysRemaining = f.daysRemaining;
    loadMap.set(key, cur);
  }
  const morningLoadPlan = Array.from(loadMap.values())
    .map((m) => {
      const rec = roundQty(Math.max(m.tgQty, m.forecastQty));
      const shortage = m.currentStock > 0 && m.currentStock < rec ? roundQty(rec - m.currentStock) : 0;
      return { ...m, recommendedLoadQty: rec, shortageQty: shortage };
    })
    .sort((a, b) => b.tgQty - a.tgQty || b.recommendedLoadQty - a.recommendedLoadQty)
    .slice(0, 14);

  // Credit Risk Scoring (behavioral, avoids falsely flagging regular prompt buyers)
  const paysByCust = new Map<string, LocalPayment[]>();
  for (const p of params.payments) {
    if (p.deleted_at || !p.customer_id) continue;
    const arr = paysByCust.get(p.customer_id) ?? [];
    arr.push(p);
    paysByCust.set(p.customer_id, arr);
  }
  const creditRisks: CustomerCreditRiskItem[] = [];
  for (const c of params.customers) {
    if (c.deleted_at || Number(c.balance || 0) <= 0) continue;
    const cSales = (salesByCust.get(c.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const cPays = (paysByCust.get(c.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    let score = 0;
    const reasons: string[] = [];

    if (c.debt_promise_date && c.debt_promise_date <= todayIso) {
      score += 40;
      reasons.push(`Va'da muddati o'tgan (${c.debt_promise_date})`);
    }
    const lastPayMs = cPays[0] ? new Date(cPays[0].created_at).getTime() : 0;
    const daysSinceLastPay = lastPayMs > 0 ? Math.floor((nowMs - lastPayMs) / 86_400_000) : null;
    if (cPays.length === 0 && cSales.filter((s) => Number(s.remaining_debt || 0) > 0).length >= 2) {
      score += 35;
      reasons.push("Birorta qarz to'lovi kiritilmagan");
    } else if (daysSinceLastPay !== null && daysSinceLastPay >= 21) {
      score += 35;
      reasons.push(`Oxirgi to'lovga ${daysSinceLastPay} kun bo'ldi`);
    } else if (daysSinceLastPay !== null && daysSinceLastPay >= 12) {
      score += 20;
      reasons.push(`${daysSinceLastPay} kundan beri to'lov yo'q`);
    }

    const debtStreak = cSales.slice(0, 3).filter((s) => Number(s.remaining_debt || 0) > 0).length;
    if (debtStreak >= 2 && (daysSinceLastPay === null || daysSinceLastPay >= 7)) {
      score += 20;
      reasons.push(`Oxirgi ${debtStreak} ta xarid qarzga qo'shilgan`);
    }
    const limit = Number(c.credit_limit || 0);
    if (limit > 0 && Number(c.balance) >= limit * 0.85) {
      score += 20;
      reasons.push(`Limitga yetgan (${fmtMoney(c.balance)} / ${fmtMoney(limit)})`);
    }

    if (score < 40) continue;
    const promiseSuffix = c.debt_promise_date ? ` (va'da sanasi: ${c.debt_promise_date})` : "";
    const reminderMessage = `Assalomu alaykum, ${c.name}! Sizdagi joriy qarz qoldig'i: ${fmtMoney(c.balance)}${promiseSuffix}. Imkoningiz bo'lganda to'lov qilib qo'yishingizni iltimos qilamiz. Rahmat!`;
    creditRisks.push({
      customer: c,
      score,
      level: score >= 65 ? "high" : "medium",
      reasons,
      daysSinceLastPay,
      reminderMessage,
    });
  }
  creditRisks.sort((a, b) => b.score - a.score || b.customer.balance - a.customer.balance);

  // ==================== GPS NEAREST-NEIGHBOR DAILY ROUTE ====================
  const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 6371 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  };

  const custByIdMap = new Map(params.customers.filter((c) => !c.deleted_at).map((c) => [c.id, c]));
  const stopSeedMap = new Map<
    string,
    { customer: LocalCustomer; reasons: string[]; tgOrderSummary: string | null }
  >();
  const upsertStopSeed = (cust: LocalCustomer, reason: string, tgSum: string | null = null) => {
    const cur = stopSeedMap.get(cust.id) ?? { customer: cust, reasons: [], tgOrderSummary: null };
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
    if (tgSum) cur.tgOrderSummary = cur.tgOrderSummary ? `${cur.tgOrderSummary}; ${tgSum}` : tgSum;
    stopSeedMap.set(cust.id, cur);
  };

  for (const ord of pendingTg) {
    const dDate = ord.delivery_date || todayIso;
    if (dDate > todayIso) continue;
    const cust = ord.customer_id ? custByIdMap.get(ord.customer_id) : undefined;
    if (!cust) continue;
    const summary = (ord.items ?? []).slice(0, 3).map((i) => `${i.product_name}×${i.quantity}`).join(", ");
    upsertStopSeed(cust, `Bot zakaz (${ord.delivery_slot || "bugun"})`, summary);
  }
  for (const al of customerAlerts) {
    upsertStopSeed(
      al.customer,
      al.isPromiseOverdue ? "Qarz va'dasi keldi" : `Odatiy qayta zakaz (${al.daysSinceLastBuy} kun)`
    );
  }

  const allStopSeeds = Array.from(stopSeedMap.values());
  const gpsSeeds = allStopSeeds.filter(
    (s) => Number.isFinite(s.customer.latitude) && Number.isFinite(s.customer.longitude)
  );
  const noGpsSeeds = allStopSeeds.filter(
    (s) => !Number.isFinite(s.customer.latitude) || !Number.isFinite(s.customer.longitude)
  );

  const dailyRouteStops: DeliveryRouteStop[] = [];
  let dailyRouteTotalKm = 0;
  if (gpsSeeds.length > 0) {
    const remaining = [...gpsSeeds];
    let curLat = Number(remaining[0].customer.latitude);
    let curLng = Number(remaining[0].customer.longitude);
    // Start from centroid-west or first telegram customer if available
    const firstTgIdx = remaining.findIndex((x) => Boolean(x.tgOrderSummary));
    if (firstTgIdx > 0) {
      curLat = Number(remaining[firstTgIdx].customer.latitude);
      curLng = Number(remaining[firstTgIdx].customer.longitude);
    }
    let isFirst = true;
    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = haversineKm(curLat, curLng, Number(remaining[i].customer.latitude), Number(remaining[i].customer.longitude));
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const chosen = remaining.splice(bestIdx, 1)[0];
      const legKm = isFirst ? 0 : Math.round(bestDist * 10) / 10;
      if (!isFirst) dailyRouteTotalKm = Math.round((dailyRouteTotalKm + legKm) * 10) / 10;
      isFirst = false;
      curLat = Number(chosen.customer.latitude);
      curLng = Number(chosen.customer.longitude);
      dailyRouteStops.push({
        customerId: chosen.customer.id,
        customerName: chosen.customer.name,
        address: chosen.customer.address ?? null,
        phone: chosen.customer.phone ?? null,
        latitude: curLat,
        longitude: curLng,
        distanceFromPrevKm: legKm,
        reasons: chosen.reasons,
        balance: Number(chosen.customer.balance || 0),
        tgOrderSummary: chosen.tgOrderSummary,
      });
    }
  }
  for (const ng of noGpsSeeds) {
    dailyRouteStops.push({
      customerId: ng.customer.id,
      customerName: ng.customer.name,
      address: ng.customer.address ?? null,
      phone: ng.customer.phone ?? null,
      latitude: null,
      longitude: null,
      distanceFromPrevKm: null,
      reasons: ng.reasons,
      balance: Number(ng.customer.balance || 0),
      tgOrderSummary: ng.tgOrderSummary,
    });
  }

  // ==================== DAILY ANOMALY SIGNALS (DEBT SPIKE & NIGHT SALE) ====================
  const anomalyAlerts: DailyAnomalyAlert[] = [];
  for (const s of todaySales) {
    const dt = new Date(s.created_at);
    const hr = dt.getHours();
    if (hr >= 1 && hr < 5) {
      const localHm = dt.toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" });
      anomalyAlerts.push({
        id: `anom-night-${s.id}`,
        kind: "night_sale",
        severity: "warning",
        title: `Tungi sotuv (${localHm}): ${s.customer_name || "Mijoz"}`,
        detail: `Summa: ${fmtMoney(s.total_sale)} · Xodim: ${s.cashier_name}`,
        time: s.created_at,
      });
    }
    if (s.customer_id && Number(s.remaining_debt || 0) >= 500_000) {
      const prevSales = (salesByCust.get(s.customer_id) ?? []).filter((x) => x.id !== s.id);
      if (prevSales.length >= 2) {
        const avgTicket = prevSales.reduce((sum, x) => sum + Number(x.total_sale || 0), 0) / prevSales.length;
        if (avgTicket > 0 && Number(s.remaining_debt) >= avgTicket * 2.5) {
          anomalyAlerts.push({
            id: `anom-spike-${s.id}`,
            kind: "debt_spike",
            severity: "warning",
            title: `Katta nasiya sakrashi: ${s.customer_name || "Mijoz"}`,
            detail: `Bugungi qarz ${fmtMoney(s.remaining_debt)} (odatiy chek ~${fmtMoney(Math.round(avgTicket))})`,
            time: s.created_at,
          });
        }
      }
    }
  }

  return {
    todayIso,
    todaySalesTotal,
    yesterdaySalesTotal,
    salesGrowthPct,
    todayCash,
    todayClick,
    todayDebtCreated,
    todayCompanyExp,
    todayPersonalExp,
    todayNetCashReady,
    topProfitProducts,
    tomorrowForecast,
    morningLoadPlan,
    creditRisks: creditRisks.slice(0, 15),
    coolingCustomers: coolingCustomers.slice(0, 10),
    customerAlerts: customerAlerts.slice(0, 12),
    dailyRouteStops: dailyRouteStops.slice(0, 16),
    dailyRouteTotalKm,
    anomalyAlerts: anomalyAlerts.slice(0, 12),
    overduePromiseCount,
    lowStockProducts,
    pendingTgOrdersCount,
    todayTgOrdersCount,
    tomorrowTgOrdersCount,
    cancelledTgOrdersCount,
    scheduledTomorrowSummary,
    rolledBackSalesCount,
  };
}

export function buildCustomerSmartSuggestion(params: {
  customer: LocalCustomer;
  sales: LocalSale[];
  products: Array<{
    product_id: string;
    name: string;
    category: string | null;
    unit: string | null;
    sell_price: number;
    kg_sell_price?: number | null;
  }>;
  customerPrices: Record<string, number>;
  payments?: LocalPayment[];
}): CustomerSmartSuggestion | null {
  const cSales = params.sales
    .filter((s) => s.customer_id === params.customer.id && s.status === "completed" && !s.deleted_at && s.items.length > 0)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 6);
  if (cSales.length === 0) return null;

  const prodMap = new Map(params.products.map((p) => [p.product_id, p]));
  const stats = new Map<
    string,
    { productId: string; productName: string; unit: string; count: number; totalQty: number; lastQty: number }
  >();

  cSales.forEach((sale, sIdx) => {
    for (const it of sale.items) {
      const cat = prodMap.get(it.product_id);
      if (!cat) continue;
      const unit = it.unit || getProductUnit(cat.name, cat.category, cat.unit);
      const key = `${it.product_id}::${unit}`;
      const cur = stats.get(key) ?? {
        productId: it.product_id,
        productName: cat.name,
        unit,
        count: 0,
        totalQty: 0,
        lastQty: roundQty(it.quantity),
      };
      cur.count += 1;
      cur.totalQty = roundQty(cur.totalQty + Number(it.quantity || 0));
      if (sIdx === 0) cur.lastQty = roundQty(it.quantity);
      stats.set(key, cur);
    }
  });

  const ranked = Array.from(stats.values())
    .filter((x) => cSales.length === 1 || x.count >= 2 || x.lastQty > 0)
    .sort((a, b) => b.count - a.count || b.lastQty - a.lastQty)
    .slice(0, 5);

  if (ranked.length === 0) return null;

  const items = ranked.map((r) => {
    const cat = prodMap.get(r.productId)!;
    const vipUnit = params.customerPrices[`${r.productId}::${r.unit}`];
    const vipBase = r.unit !== "kg" ? params.customerPrices[r.productId] : undefined;
    const vip = vipUnit && vipUnit > 0 ? vipUnit : vipBase && vipBase > 0 ? vipBase : 0;
    const defaultPrice =
      r.unit === "kg" && cat.kg_sell_price && cat.kg_sell_price > 0 ? cat.kg_sell_price : cat.sell_price;
    const qty = r.count >= 2 ? roundQty(Math.round((r.totalQty / r.count) * 2) / 2 || r.lastQty) : r.lastQty;
    return {
      productId: r.productId,
      productName: r.productName,
      unit: r.unit,
      quantity: qty,
      unitPrice: vip > 0 ? vip : defaultPrice,
      isVipPrice: vip > 0,
    };
  });

  const estimatedTotal = items.reduce((s, it) => s + Math.round(it.quantity * it.unitPrice), 0);
  const summaryText = items.map((it) => `${it.quantity} ${it.unit} ${it.productName}`).slice(0, 2).join(", ") + (items.length > 2 ? ` +${items.length - 2}` : "");

  // Lightweight single-customer credit risk check
  let creditRisk: CustomerCreditRiskItem | null = null;
  if (Number(params.customer.balance || 0) > 0) {
    const todayIso = localDateISO();
    let score = 0;
    const reasons: string[] = [];
    if (params.customer.debt_promise_date && params.customer.debt_promise_date <= todayIso) {
      score += 40;
      reasons.push(`Va'da o'tgan (${params.customer.debt_promise_date})`);
    }
    const cPays = (params.payments ?? []).filter((p) => !p.deleted_at && p.customer_id === params.customer.id);
    const lastPayMs = cPays[0] ? new Date(cPays[0].created_at).getTime() : 0;
    const daysSinceLastPay = lastPayMs > 0 ? Math.floor((Date.now() - lastPayMs) / 86_400_000) : null;
    if (daysSinceLastPay !== null && daysSinceLastPay >= 21) {
      score += 35;
      reasons.push(`${daysSinceLastPay} kun to'lovsiz`);
    }
    const limit = Number(params.customer.credit_limit || 0);
    if (limit > 0 && Number(params.customer.balance) >= limit * 0.85) {
      score += 20;
      reasons.push("Limitga yaqin");
    }
    if (score >= 40) {
      creditRisk = {
        customer: params.customer,
        score,
        level: score >= 65 ? "high" : "medium",
        reasons,
        daysSinceLastPay,
        reminderMessage: `Assalomu alaykum, ${params.customer.name}! Joriy qarzingiz ${fmtMoney(params.customer.balance)}. Rahmat!`,
      };
    }
  }

  return {
    customerId: params.customer.id,
    sampleSalesCount: cSales.length,
    items,
    estimatedTotal,
    summaryText,
    creditRisk,
  };
}

export interface OfflineAiConversationContext {
  lastCustomerId?: string | null;
  lastProductId?: string | null;
}

export function answerOfflineAiQuestion(
  question: string,
  insights: OfflineBusinessInsights,
  customers: LocalCustomer[],
  extra?: {
    products?: LocalProduct[];
    sales?: LocalSale[];
    payments?: LocalPayment[];
    context?: OfflineAiConversationContext;
    onUpdateContext?: (next: OfflineAiConversationContext) => void;
  }
): string {
  const q = toLatin(question || "").toLowerCase();
  const qRep = applyUzbekLexiconRepair(q);
  const qNorm = normalizeFuzzyText(q);

  if (qRep.includes("ai_vs_agent") || /\b(agentmi|ai yaxshi|sun'?iy intellekt yaxshi|farqi nima)\b/i.test(q)) {
    return (
      `🧠 AI MI YAXSHIMI YOKI AGENTLAR?\n` +
      `• Kichik oflayn AI (til tushunish, klassifikator): gapning ma'nosini tez aniqlaydi, lekin yolg'iz o'zi baza bilan ishlamaydi.\n` +
      `• Agentlar: aniq vazifali jamoa — 1) Til agenti (sheva/ovoz tuzatadi), 2) Kichik AI agenti (niyat va ishonch foizini beradi), 3) Katalog agenti (telefoningizdagi tovarlarni topadi), 4) Nazorat agenti (pul/qarz xavfini tekshiradi), 5) Tahlil agenti (hisobot va maslahat beradi).\n` +
      `✅ SavdoPro uchun eng yaxshi yechim: Agentlar ichida ishlaydigan kichik oflayn AI! Chunki katta generativ AI (1–2 GB) telefonda sekin ishlaydi va pulni adashtirishi mumkin.`
    );
  }

  // 0) Ovozli / Matnli Savdo Kalkulyatori ("50 ming dan 12 ta nechpul?", "48000 * 15", "250 ming qo'sh 180 ming")
  const calcLatin = preprocessUzbekSpokenNumbers(q.replace(/[‘’`ʻʼ']/g, ""));
  const calcMul = calcLatin.match(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?\s*(?:dan|x|\*|kopaytir\w*|marta)\s*(\d+(?:[.,]\d+)?)\s*(?:ta|dona|pachka|kg|kilo)?/i);
  if (calcMul && /\b(nech\w*|qancha|hisob\w*|jami|\*)\b/i.test(calcLatin)) {
    const a = parseUzbekNumberToken(calcMul[1].replace(",", "."), calcMul[2]);
    const b = Number(calcMul[3].replace(",", "."));
    if (a > 0 && b > 0) {
      return `🧮 HISOB NATIJASI: ${fmtMoney(a)} × ${b} = ${fmtMoney(roundMoney(a * b))}`;
    }
  }
  const calcAdd = calcLatin.match(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?\s*(?:\+|qosh\w*|pilus|plyus)\s*(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?/i);
  if (calcAdd) {
    const a = parseUzbekNumberToken(calcAdd[1].replace(",", "."), calcAdd[2]);
    const b = parseUzbekNumberToken(calcAdd[3].replace(",", "."), calcAdd[4]);
    return `🧮 HISOB NATIJASI: ${fmtMoney(a)} + ${fmtMoney(b)} = ${fmtMoney(roundMoney(a + b))}`;
  }
  const calcSub = calcLatin.match(/(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?\s*(?:-|ayir\w*|minus)\s*(\d+(?:[.,]\d+)?)\s*(ming|mln|million|k)?/i);
  if (calcSub && (/\b(ayir\w*|minus)\b/i.test(calcLatin) || calcLatin.includes("-"))) {
    const a = parseUzbekNumberToken(calcSub[1].replace(",", "."), calcSub[2]);
    const b = parseUzbekNumberToken(calcSub[3].replace(",", "."), calcSub[4]);
    return `🧮 HISOB NATIJASI: ${fmtMoney(a)} − ${fmtMoney(b)} = ${fmtMoney(roundMoney(a - b))}`;
  }

  // 0b) Telefondagi katalog / mahsulotlar ro'yxati va narxlari
  if (/\b(katalog|mahsulotlar|tovarlar|nimalar bor|qanaqa tovar|qanaqa mahsulot|narxnom|narxlar|prays|price)\b/i.test(qRep) || /\b(qanaqa mahsulot|mahsulotlar|katalog|royxat|ro'yxat|narxlar|narxlari|nima bor)\b/i.test(q)) {
    if (!extra?.products?.length) {
      return "Hozircha telefonda mahsulotlar katalogi yuklanmagan.";
    }
    const activeP = extra.products.filter((p) => !p.deleted_at);
    const lines = activeP.slice(0, 12).map((p, idx) => {
      const u = getProductUnit(p.name, p.category, p.unit);
      const kgNote = p.kg_sell_price && p.kg_sell_price > 0 ? ` / ${fmtMoney(p.kg_sell_price)} kg` : "";
      return `${idx + 1}. ${p.name}: ${fmtMoney(p.sell_price)} (${u})${kgNote}`;
    });
    return `📋 TELEFONDAGI MAHSULOTLAR (${activeP.length} ta):\n${lines.join("\n")}${activeP.length > 12 ? `\n...va yana ${activeP.length - 12} ta mahsulot.` : ""}`;
  }

  // 0c) Haftalik va oylik savdo tahlili
  if (extra?.sales?.length && /\b(shu hafta|haftalik|hafta|shu oy|oylik|oyda)\b/i.test(q)) {
    const isMonth = /\b(oy|oylik|oyda)\b/i.test(q);
    const daysBack = isMonth ? 30 : 7;
    const cutoff = Date.now() - daysBack * 86_400_000;
    const periodSales = extra.sales.filter(
      (s) => s.status === "completed" && !s.deleted_at && new Date(s.created_at).getTime() >= cutoff
    );
    const sum = periodSales.reduce((acc, s) => acc + Number(s.total_sale || 0), 0);
    const debt = periodSales.reduce((acc, s) => acc + Number(s.remaining_debt || 0), 0);
    const paid = periodSales.reduce((acc, s) => acc + Number(s.amount_paid || 0), 0);
    return (
      `📅 OXIRGI ${daysBack} KUNLIK SAVDO TAHLILI:\n` +
      `• Cheklar soni: ${periodSales.length} ta\n` +
      `• Jami savdo: ${fmtMoney(sum)}\n` +
      `• To'langan: ${fmtMoney(paid)} | Qarzga yozilgan: ${fmtMoney(debt)}`
    );
  }

  // 0d) Sotilmayotgan tovarlar (Dead stock)
  if (extra?.products?.length && extra?.sales?.length && /\b(sotilmay|turib qolgan|otmay|o'tmay|dead)\b/i.test(q)) {
    const soldSet = new Set<string>();
    const cutoff30 = Date.now() - 30 * 86_400_000;
    for (const s of extra.sales) {
      if (s.status !== "completed" || s.deleted_at) continue;
      if (new Date(s.created_at).getTime() < cutoff30) continue;
      for (const it of s.items ?? []) soldSet.add(it.product_id);
    }
    const dead = extra.products.filter((p) => !p.deleted_at && !soldSet.has(p.id));
    if (dead.length === 0) {
      return "Oxirgi 30 kunda ombordagi barcha tovarlar sotilgan — turib qolgan mahsulot yo'q.";
    }
    return `🧊 OXIRGI 30 KUNDA SOTILMAGAN TOVARLAR (${dead.length} ta):\n${dead.slice(0, 8).map((p, i) => `${i + 1}. ${p.name}`).join("\n")}`;
  }

  // 0e) Xodimlar kesimida reyting
  if (extra?.sales?.length && /\b(kim kop|kim ko'p|xodim|ishchi|sotuvchi|reyting)\b/i.test(q)) {
    const todaySales = extra.sales.filter(
      (s) => s.status === "completed" && !s.deleted_at && localDateISO(s.created_at) === insights.todayIso
    );
    const byW = new Map<string, { name: string; cnt: number; sum: number }>();
    for (const s of todaySales) {
      const k = (s as { worker_name?: string | null }).worker_name || s.cashier_name || "Xodim";
      const cur = byW.get(k) ?? { name: k, cnt: 0, sum: 0 };
      cur.cnt += 1;
      cur.sum += Number(s.total_sale || 0);
      byW.set(k, cur);
    }
    const list = Array.from(byW.values()).sort((a, b) => b.sum - a.sum);
    if (list.length === 0) return "Bugun hali birorta xodimda savdo qayd etilmagan.";
    return `🏅 BUGUNGI XODIMLAR REYTINGI:\n${list.map((w, i) => `${i + 1}. ${w.name}: ${fmtMoney(w.sum)} (${w.cnt} ta chek)`).join("\n")}`;
  }

  if (/\b(kecha|taqqos|o'sish|osish|dinamik)\b/i.test(q)) {
    const pctText =
      insights.salesGrowthPct === null
        ? "kecha sotuv kiritilmagan"
        : insights.salesGrowthPct >= 0
          ? `+${insights.salesGrowthPct}% o'sish`
          : `${insights.salesGrowthPct}% pasayish`;
    return (
      `📊 KECHA vs BUGUN TAQQOSLASH:\n` +
      `• Bugungi savdo (${insights.todayIso}): ${fmtMoney(insights.todaySalesTotal)}\n` +
      `• Kechagi savdo: ${fmtMoney(insights.yesterdaySalesTotal)}\n` +
      `• Farq dinamikasi: ${pctText}\n` +
      `• Bugun tayyor pul: ${fmtMoney(insights.todayNetCashReady)}`
    );
  }

  if (/\b(marshrut|yol|yo'l|bekat|qayerga|aylan)\b/i.test(q)) {
    if (insights.dailyRouteStops.length === 0) {
      return "Bugun rejalashtirilgan Telegram zakaz yoki qayta kirish kerak mijozlar topilmadi.";
    }
    const lines = insights.dailyRouteStops.slice(0, 7).map((st, idx) => {
      const dist = st.distanceFromPrevKm !== null && idx > 0 ? ` (~${st.distanceFromPrevKm} km)` : "";
      const tag = st.tgOrderSummary ? `📦 ${st.tgOrderSummary}` : st.reasons[0] || "";
      return `${idx + 1}. ${st.customerName}${dist} — ${tag}`;
    });
    return (
      `📍 AI KUNLIK MARSHRUT (${insights.dailyRouteStops.length} bekat${insights.dailyRouteTotalKm > 0 ? ` · ~${insights.dailyRouteTotalKm} km` : ""}):\n` +
      lines.join("\n")
    );
  }

  if (/\b(tugayot|astatka|qoldiq|kam qol)\b/i.test(q)) {
    const lowRunway = insights.morningLoadPlan
      .filter((m) => (m.daysRemaining !== null && m.daysRemaining <= 4) || (m.currentStock > 0 && m.currentStock <= 10))
      .slice(0, 6);
    if (lowRunway.length === 0 && insights.lowStockProducts.length === 0) {
      return "Omborda 4 kundan kam zaxirasi qolgan tovarlar hozircha aniqlanmadi.";
    }
    const lines =
      lowRunway.length > 0
        ? lowRunway.map(
            (m, i) =>
              `${i + 1}. ${m.productName}: ${m.currentStock} ${m.unit}${m.daysRemaining !== null ? ` (~${m.daysRemaining} kun)` : ""}`
          )
        : insights.lowStockProducts
            .slice(0, 6)
            .map((p, i) => `${i + 1}. ${p.name}: ${p.stock_qty} ${p.unit || "dona"}`);
    return `⏳ TUGAYOTGAN / KAM QOLGAN TOVARLAR:\n${lines.join("\n")}`;
  }

  // Entity-aware customer lookup (+ multi-turn pronoun follow-up: "u qancha qarzdor?", "oxirgi to'lovi qachon?", "unga")
  let matchedCust: LocalCustomer | null = null;
  let bestCustScore = 0;
  for (const c of customers) {
    if (c.deleted_at) continue;
    const cNorm = normalizeFuzzyText(c.name);
    if (cNorm.length < 3) continue;
    if (qNorm.includes(cNorm)) {
      if (cNorm.length > bestCustScore) {
        bestCustScore = cNorm.length;
        matchedCust = c;
      }
    } else {
      const firstTok = cNorm.split(" ")[0];
      if (firstTok.length >= 4 && qNorm.includes(firstTok) && firstTok.length > bestCustScore) {
        bestCustScore = firstTok.length;
        matchedCust = c;
      }
    }
  }
  const hasCustomerPronoun = /\b(unga|uning|uni|o'sha|osha|oxirgi tolov|oxirgi to'lov|oxirgi xarid|qarzini|tel|telefon|raqami|manzil)\b/i.test(q);
  if (!matchedCust && hasCustomerPronoun && extra?.context?.lastCustomerId) {
    const prev = customers.find((c) => !c.deleted_at && c.id === extra.context!.lastCustomerId) ?? null;
    if (prev) {
      matchedCust = prev;
      bestCustScore = 10;
    }
  }
  if (matchedCust && bestCustScore >= 4) {
    extra?.onUpdateContext?.({ ...extra.context, lastCustomerId: matchedCust.id });
    const cSales = (extra?.sales ?? [])
      .filter((s) => s.customer_id === matchedCust!.id && s.status === "completed" && !s.deleted_at)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const cPays = (extra?.payments ?? [])
      .filter((p) => p.customer_id === matchedCust!.id && !p.deleted_at)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const lastSaleLine = cSales[0]
      ? `• Oxirgi xarid (${cSales[0].created_at.slice(0, 10)}): ${fmtMoney(cSales[0].total_sale)} — ${(cSales[0].items ?? []).slice(0, 3).map((i) => `${i.product_name}×${i.quantity}`).join(", ")}`
      : "• Xaridlar tarixi topilmadi";
    const lastPayLine = cPays[0]
      ? `• Oxirgi to'lov (${cPays[0].created_at.slice(0, 10)}): ${fmtMoney(cPays[0].amount)} (${cPays[0].method})`
      : "";
    const phoneLine = matchedCust.phone ? `• Telefon: ${matchedCust.phone}` : "";
    return [
      `🏪 MIJOZ PROFILI — ${matchedCust.name}:`,
      `• Joriy qarz: ${fmtMoney(matchedCust.balance)}${matchedCust.debt_promise_date ? ` (va'da: ${matchedCust.debt_promise_date})` : ""}`,
      matchedCust.credit_limit > 0 ? `• Qarz limiti: ${fmtMoney(matchedCust.credit_limit)}` : "",
      phoneLine,
      lastSaleLine,
      lastPayLine,
    ]
      .filter(Boolean)
      .join("\n");
  }

  // Entity-aware product lookup (+ multi-turn follow-up: "buni narxi?", "qancha qoldi?")
  if (extra?.products?.length) {
    let matchedProd: LocalProduct | null = null;
    let bestProdLen = 0;
    for (const p of extra.products) {
      if (p.deleted_at) continue;
      const pNorm = normalizeFuzzyText(p.name);
      if (pNorm.length >= 3 && qNorm.includes(pNorm) && pNorm.length > bestProdLen) {
        bestProdLen = pNorm.length;
        matchedProd = p;
      }
    }
    const hasProdPronoun = /\b(buni|buning|o'sha tovar|narxi qancha|qancha qoldi)\b/i.test(q);
    if (!matchedProd && hasProdPronoun && extra?.context?.lastProductId) {
      matchedProd = extra.products.find((p) => !p.deleted_at && p.id === extra.context!.lastProductId) ?? null;
    }
    if (matchedProd) {
      extra?.onUpdateContext?.({ ...extra.context, lastProductId: matchedProd.id });
      const fItem = insights.tomorrowForecast.find((f) => f.productId === matchedProd!.id);
      const u = matchedProd.unit || "dona";
      return [
        `📦 TOVAR HOLATI — ${matchedProd.name}:`,
        `• Narx: ${fmtMoney(matchedProd.sell_price)} / ${u}${matchedProd.kg_sell_price ? ` (${fmtMoney(matchedProd.kg_sell_price)} / kg)` : ""}`,
        `• Ombordagi astatka: ${matchedProd.stock_qty} ${u}`,
        fItem
          ? `• Oxirgi 7 kun: ${fItem.soldLast7Days} ${fItem.unit} (kuniga o'rtacha ${fItem.dailyAvgQty} ${fItem.unit}${fItem.daysRemaining !== null ? `, ~${fItem.daysRemaining} kunga yetadi` : ""})`
          : "• Oxirgi 7 kunda bu tovardan sotuv qayd etilmagan.",
      ].join("\n");
    }
  }

  if (/\b(sovib|yoqol|yo'qol|kelmay|tashlab|churn)\b/i.test(q)) {
    if (insights.coolingCustomers.length === 0) {
      return "Hozircha sovib qolgan doimiy mijozlar aniqlanmadi — do'konlar muntazam olayapti.";
    }
    const lines = insights.coolingCustomers
      .slice(0, 5)
      .map(
        (c, i) =>
          `${i + 1}. ${c.customer.name}: ${c.daysSinceLastBuy} kun o'tdi (odatda har ${c.avgIntervalDays} kunda) · oxirgi: ${c.usualItemsSummary}`
      );
    return `❄️ SOVIB QOLAYOTGAN DO'KONLAR:\n${lines.join("\n")}`;
  }

  if (/\b(xavf|nasiya|kechikkan)\b/i.test(q)) {
    if (insights.creditRisks.length === 0) {
      return "Hozircha yuqori qarz xavfi aniqlangan mijozlar yo'q.";
    }
    const lines = insights.creditRisks
      .slice(0, 5)
      .map(
        (r, i) =>
          `${i + 1}. ${r.customer.name} (${r.level === "high" ? "🔴 Yuqori" : "🟠 O'rta"}): ${fmtMoney(r.customer.balance)} — ${r.reasons[0] || ""}`
      );
    return `⚠️ QARZ XAVFI RADARI:\n${lines.join("\n")}`;
  }

  if (/\b(telegram|bot|reja|yetkaz|navbat|ertangi yuk)\b/i.test(q)) {
    const schedLines =
      insights.scheduledTomorrowSummary.length > 0
        ? "\n📦 Ertangi bot zakazlar yuk xaritasi:\n" +
          insights.scheduledTomorrowSummary.slice(0, 8).map((s) => `• ${s.productName}: ${s.qty} ${s.unit}`).join("\n")
        : "";
    return (
      `📲 TELEGRAM BUYURTMALAR HOLATI:\n` +
      `• Kutilayotgan jami zakaz: ${insights.pendingTgOrdersCount} ta\n` +
      `• Bugungi / shoshilinch: ${insights.todayTgOrdersCount} ta\n` +
      `• Ertaga rejalashtirilgan: ${insights.tomorrowTgOrdersCount} ta\n` +
      `• Mijoz bekor qilganlar: ${insights.cancelledTgOrdersCount} ta` +
      schedLines
    );
  }

  if (/\b(bekor|audit|shubha|nazora)\b/i.test(q)) {
    return (
      `🛡️ BUGUNGI NAZORAT SIGNALLARI (${insights.todayIso}):\n` +
      `• Bekor qilingan / o'chirilgan sotuvlar: ${insights.rolledBackSalesCount} ta\n` +
      `• Mijoz bekor qilgan Telegram zakazlar: ${insights.cancelledTgOrdersCount} ta\n` +
      `• Batafsil ko'rish uchun: Boshliq Nazorati -> 🛡️ Nazorat Radari bo'limiga kiring.`
    );
  }

  if (/\b(ertaga|yuk|olish|kerak|prognoz|qancha tovar)\b/i.test(q)) {
    if (insights.tomorrowForecast.length === 0) {
      return "Oxirgi 7 kunda sotuv ma'lumoti yetarli emas — kamida bir necha sotuvdan keyin ertangi yuk prognozi chiqadi.";
    }
    const lines = insights.tomorrowForecast.slice(0, 6).map(
      (f, idx) =>
        `${idx + 1}. ${f.productName}: kuniga o'rtacha ${f.dailyAvgQty} ${f.unit} -> ertaga kamida ${f.recommendedTomorrowQty} ${f.unit} olish tavsiya`
    );
    return `📦 Oxirgi 7 kunlik tezlik bo'yicha ERTANGI YUK PROGNOZI (+15% zaxira):\n${lines.join("\n")}`;
  }

  if (/\b(kassa|naqd|tayyor|topshiril|pul|rasxod)\b/i.test(q)) {
    return (
      `💵 BUGUNGI KASSA (${insights.todayIso}):\n` +
      `• Jami sotuv: ${fmtMoney(insights.todaySalesTotal)}\n` +
      `• Naqd tushum: ${fmtMoney(insights.todayCash)} | Click: ${fmtMoney(insights.todayClick)}\n` +
      `• Ishxona rasxodi: -${fmtMoney(insights.todayCompanyExp)} | O'zim uchun: -${fmtMoney(insights.todayPersonalExp)}\n` +
      `✅ Tayyor topshiriladigan pul: ${fmtMoney(insights.todayNetCashReady)}`
    );
  }

  if (/\b(qarz|qarzdor|va'da|vada|kimdan|berishi)\b/i.test(q)) {
    const debtors = customers
      .filter((c) => !c.deleted_at && c.balance > 0)
      .sort((a, b) => b.balance - a.balance);
    const totalDebt = debtors.reduce((s, c) => s + Number(c.balance || 0), 0);
    if (debtors.length === 0) return "Hozircha qarzdor mijozlar yo'q.";
    const top5 = debtors
      .slice(0, 5)
      .map(
        (c, i) =>
          `${i + 1}. ${c.name}: ${fmtMoney(c.balance)}${c.debt_promise_date ? ` (va'da: ${c.debt_promise_date})` : ""}`
      )
      .join("\n");
    return `📒 Jami ${debtors.length} ta qarzdor (${fmtMoney(totalDebt)}):\n${top5}`;
  }

  if (/\b(foyda|daromad|top|ko'p|kop|sotilgan)\b/i.test(q)) {
    if (insights.topProfitProducts.length === 0) {
      return "Oxirgi 7 kunda foyda hisoblash uchun sotuvlar topilmadi.";
    }
    const lines = insights.topProfitProducts
      .slice(0, 5)
      .map((p, i) => `${i + 1}. ${p.name}: ${p.qty} ta · tushum ${fmtMoney(p.revenue)} · foyda ${fmtMoney(p.profit)}`);
    return `📈 Oxirgi 7 kunning ENG FOYDALI TOVARLARI:\n${lines.join("\n")}`;
  }

  if (/\b(kirish|zakaz|eslat|mijoz)\b/i.test(q) && !/\b(yaxshi|top|eng ko'p|doimiy)\b/i.test(q)) {
    if (insights.customerAlerts.length === 0) {
      return "Bugun muddati kelgan qayta zakaz yoki kechikkan qarz va'dasi topilmadi.";
    }
    const lines = insights.customerAlerts.slice(0, 5).map(
      (a, i) =>
        `${i + 1}. ${a.customer.name} (${a.isPromiseOverdue ? "QARZ VA'DASI KELDI" : `${a.daysSinceLastBuy} kun o'tdi`}) · oxirgi: ${a.usualItemsSummary}`
    );
    return `🔔 BUGUN KIRISH KERAK BO'LGAN MIJOZLAR:\n${lines.join("\n")}`;
  }

  if (/\b(yaxshi mijoz|top mijoz|doimiy|eng zo'r|eng zor|vip mijoz)\b/i.test(q)) {
    const activeSales = (extra?.sales ?? []).filter((s) => s.status === "completed" && !s.deleted_at);
    if (activeSales.length === 0) {
      return "Top mijozlar reytingini tuzish uchun hozircha sotuvlar yetarli emas.";
    }
    const byCust = new Map<string, { name: string; count: number; total: number }>();
    for (const s of activeSales) {
      if (!s.customer_id) continue;
      const cur = byCust.get(s.customer_id) ?? { name: s.customer_name || "Mijoz", count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(s.total_sale || 0);
      byCust.set(s.customer_id, cur);
    }
    const top = Array.from(byCust.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
    if (top.length === 0) return "Mijozlar bo'yicha sotuv statistikasi topilmadi.";
    return (
      `🏆 ENG FAOL MIJOZLAR:\n` +
      top.map((t, i) => `${i + 1}. ${t.name}: ${t.count} marta xarid, jami ${fmtMoney(t.total)}`).join("\n")
    );
  }

  if (/\b(xulosa|maslahat|tahlil|ahvol|biznes|vaziyat|kunlik hisobot)\b/i.test(q) || qRep.includes("xulosa")) {
    const pctNote =
      insights.salesGrowthPct === null
        ? ""
        : insights.salesGrowthPct >= 0
          ? `, kechadan ${insights.salesGrowthPct} foizga ko'p`
          : `, kechadan ${Math.abs(insights.salesGrowthPct)} foizga kam`;
    const topRisk = insights.creditRisks[0];
    const lowItem = insights.morningLoadPlan.find((m) => m.daysRemaining !== null && m.daysRemaining <= 3);
    return [
      `🧠 BUGUNGI BIZNES XULOSA VA MASLAHAT (${insights.todayIso}):`,
      `1. Bugun jami ${fmtMoney(insights.todaySalesTotal)} savdo qilindi${pctNote}. Kassada tayyor topshiriladigan pul: ${fmtMoney(insights.todayNetCashReady)}.`,
      insights.pendingTgOrdersCount > 0
        ? `2. Telegram botda ${insights.pendingTgOrdersCount} ta kutilayotgan buyurtma bor (${insights.todayTgOrdersCount} tasi bugun yetkazilishi kerak).`
        : `2. Hozircha bajarilmagan Telegram buyurtma yo'q.`,
      topRisk
        ? `3. E'tibor bering: ${topRisk.customer.name} da ${fmtMoney(topRisk.customer.balance)} qarz xavfi yuqori — eslatma yuborish tavsiya.`
        : `3. Yuqori qarz xavfidagi mijozlar hozircha yo'q.`,
      lowItem
        ? `4. Ombor maslahati: ${lowItem.productName} atigi ~${lowItem.daysRemaining} kunga yetadi, qo'shimcha yuk olish kerak.`
        : `4. Asosiy tovarlar zaxirasi yetarli darajada.`,
    ].join("\n");
  }

  if (/\b(rahmat|raxmat|baraka|zo'r|zor|gap yo'q)\b/i.test(q) || qRep.includes("rahmat")) {
    return "Arzimaydi! Savdolaringiz barakali va daromadli bo'lsin. Yana biror hisobot, marshrut yoki buyruq kerak bo'lsa bemalol so'rang.";
  }

  if (/\b(salom|assalom|qalay|qalesiz|yordam|nima qila olasan|imkoniyat|funksiya)\b/i.test(q) || qRep.includes("salom") || qRep.includes("yordam")) {
    return (
      `Assalomu alaykum! Men SavdoPro Kichik Oflayn AI va 5-Agentli yordamchiman. Sof o'zbek tilida sizga quyidagilarda yordam beraman:\n` +
      `• Buyruqlar: "Abdulajonga 5 pachka 1k paket qarzga", "Omborga 20 ta 1k paket kirim", "Abdulajonga 3 kundan keyin va'da", "1k paket narxini 52 ming qil", "Abdulajondan 2 ta 1k paket vozvrat", "Zapravka 50 ming rasxod".\n` +
      `• Tahlil va ovozli javob: "Bugungi xulosa va maslahat", "Kecha va bugun taqqoslash", "Abdulajon qancha qarzdor?", "Bugungi marshrut qayerga?", "50 ming dan 12 ta nechpul?".`
    );
  }

  if (qRep.includes("suhbat")) {
    return "Men asosan SavdoPro savdo, ombor, qarz, rasxod va tahlil bo'yicha oflayn ishlayman (internet ham kerak emas). Ob-havo yoki hazildan ko'ra sizga bugungi kassa, qarzdorlar va yuk rejasini aniq hisoblab bera olaman!";
  }

  const miniPred = classifyUzbekWithMiniAi(question);
  if (miniPred.confidence >= 45 && miniPred.intent !== "qa" && miniPred.intent !== "chat") {
    return (
      `🤖 Kichik AI bu gapni "${miniPred.label}" (${miniPred.confidence}%) buyrug'iga o'xshatdi.\n` +
      `Uni bajarish uchun tepadan "Buyruq" bo'limiga o'ting va shu matnni kiriting: "${question.trim()}"`
    );
  }

  return (
    `🤖 Oflayn Savdo AI yordamchiman (${insights.todayIso}). Menga sof o'zbek tilida shunday savol yoki buyruq bering:\n` +
    `• "Bugungi xulosa va maslahat ber" yoki "AI yaxshimi yoki agentlar?"\n` +
    `• "Abdulajon qancha qarzdor?" yoki "1k paket qancha qoldi?"\n` +
    `• "50 ming dan 12 ta nechpul?" yoki "Menda qanaqa mahsulotlar bor?"\n` +
    `• "Zapravka 70 ming rasxod" yoki "Abdulajonga qarz eslatma yubor"`
  );
}

// ==================== SHIFT CASH RECONCILIATION EXPLAINER ====================

export interface ShiftReconciliationAnalysis {
  difference: number;
  status: "ok" | "shortage" | "surplus";
  headline: string;
  clues: string[];
}

/**
 * Smena yopishda yoki tarixda kassa farqi chiqsa, shu vaqt oralig'idagi rasxod,
 * naqd vozvrat va Click tushumlarini solishtirib ehtimoliy sababini tushuntiradi.
 */
export function analyzeShiftReconciliation(params: {
  expectedCash: number;
  closingCash: number;
  expenses: LocalExpense[];
  returns: LocalReturn[];
  payments: LocalPayment[];
}): ShiftReconciliationAnalysis {
  const diff = Math.round(Number(params.closingCash || 0) - Number(params.expectedCash || 0));
  const absDiff = Math.abs(diff);

  if (absDiff < 1000) {
    return {
      difference: diff,
      status: "ok",
      headline: "Kassa balansda — sezilarli farq yo'q.",
      clues: [],
    };
  }

  const companyExp = params.expenses
    .filter((e) => !e.deleted_at && e.scope === "company")
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  const personalExp = params.expenses
    .filter((e) => !e.deleted_at && e.scope === "personal")
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  const totalExp = companyExp + personalExp;
  const cashRefunds = params.returns
    .filter((r) => !r.deleted_at && r.refund_method === "cash_refund")
    .reduce((s, r) => s + Number(r.total_return || 0), 0);
  const clickTotal = params.payments
    .filter((p) => !p.deleted_at && p.method === "click")
    .reduce((s, p) => s + Number(p.amount || 0), 0);

  const clues: string[] = [];

  if (diff < 0) {
    if (totalExp > 0 && Math.abs(absDiff - totalExp) < 1000) {
      clues.push(
        `Kamomad (${fmtMoney(absDiff)}) smenadagi jami rasxodlarga (${fmtMoney(totalExp)}) teng — kutilgan kassadan allaqachon ayrilgan rasxod qayta chegirilmaganini tekshiring.`
      );
    } else {
      if (companyExp > 0 && Math.abs(absDiff - companyExp) < 1000) {
        clues.push(
          `Kamomad aynan ishxona rasxodiga (${fmtMoney(companyExp)}) teng — ikki marta ayrilgan bo'lishi mumkin.`
        );
      }
      if (personalExp > 0 && Math.abs(absDiff - personalExp) < 1000) {
        clues.push(
          `Kamomad aynan o'zim uchun rasxodga (${fmtMoney(personalExp)}) teng.`
        );
      }
    }
    if (cashRefunds > 0 && Math.abs(absDiff - cashRefunds) < 1000) {
      clues.push(`Kamomad naqd vozvrat summasiga (${fmtMoney(cashRefunds)}) teng.`);
    }
    if (totalExp > 0 && clues.length === 0) {
      clues.push(
        `Smenada ${fmtMoney(totalExp)} rasxod urilgan (ishxona: ${fmtMoney(companyExp)}, shaxsiy: ${fmtMoney(personalExp)}) — kiritilmay qolgan xarajat yo'qligini tekshiring.`
      );
    }
    if (clickTotal > 0 && clickTotal >= absDiff * 0.5) {
      clues.push(
        `Smenada ${fmtMoney(clickTotal)} Click qabul qilingan — naqd o'rniga Click deb urilgan (yoki teskari) chek yo'qligini ko'ring.`
      );
    }
    if (clues.length === 0) {
      clues.push(
        "Rasxod kiritilmay qolgani, qaytimda adashilgani yoki sotuv naqd emas qarzga/Clickga urilgani sabab bo'lishi mumkin."
      );
    }
    return {
      difference: diff,
      status: "shortage",
      headline: `Kassada ${fmtMoney(absDiff)} kamomad chiqmoqda`,
      clues,
    };
  }

  // diff > 0 (ortiqcha pul)
  if (totalExp > 0 && Math.abs(absDiff - totalExp) < 1000) {
    clues.push(
      `Ortiqcha summa (${fmtMoney(absDiff)}) smena rasxodiga (${fmtMoney(totalExp)}) teng — xarajat shaxsiy cho'ntakdan qilinib kassadan olinmagan bo'lishi mumkin.`
    );
  }
  if (clickTotal > 0 && clickTotal >= absDiff * 0.5) {
    clues.push(
      `Click sifatida ${fmtMoney(clickTotal)} kiritilgan — mijoz aslida naqd bergan chek Click deb belgilangan bo'lishi mumkin.`
    );
  }
  if (clues.length === 0) {
    clues.push(
      "Kassaga kirim qilinmay qolgan eski qarz to'lovi yoki avans naqd puli qolgan bo'lishi mumkin."
    );
  }
  return {
    difference: diff,
    status: "surplus",
    headline: `Kassada ${fmtMoney(absDiff)} ortiqcha pul bor`,
    clues,
  };
}
