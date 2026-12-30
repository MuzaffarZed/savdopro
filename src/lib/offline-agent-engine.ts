/**
 * SavdoPro Kichkina Oflayn AI & 5-Agentli Savdo Dvigateli (100% Oflayn, ~0 KB model)
 *
 * Arxitektura:
 * - Haqiqiy kichik statistik ML model (Word + Char-Ngram Naive Bayes / Softmax klassifikator)
 * - Telefonda foydalanuvchi o'rgatgan iboralarni localStorage da doimiy eslab qoladi (Online Learning)
 * - 5 ta ixtisoslashgan lokal agent (Til -> Kichik AI -> Katalog -> Xavf/Moliya -> Tahlil)
 * - Hech qanday pul gallyutsinatsiyasi yo'q: hisob-kitob faqat qat'iy deterministik!
 * Dasturchi: MuzaffarZed
 */

import { toLatin } from "./search-utils";
import { applyUzbekLexiconRepair, getUzbekLexiconStats, stemUzbekTradeWord } from "./uzbek-lexicon";

export type MiniAiIntent =
  | "sale"
  | "expense_company"
  | "expense_personal"
  | "payment"
  | "promise"
  | "remind"
  | "price_update"
  | "stock_in"
  | "return"
  | "qa"
  | "chat";

export const MINI_AI_INTENT_LABELS: Record<MiniAiIntent, string> = {
  sale: "Sotuv",
  expense_company: "Ishxona rasxodi",
  expense_personal: "Shaxsiy rasxod",
  payment: "Qarz to'lovi",
  promise: "Va'da sanasi",
  remind: "Eslatma / SMS",
  price_update: "Narx yangilash",
  stock_in: "Ombor kirimi",
  return: "Vozvrat",
  qa: "Savol / Tahlil",
  chat: "Suhbat",
};

export interface MiniAiPrediction {
  intent: MiniAiIntent;
  label: string;
  confidence: number; // 0..100
  top3: Array<{ intent: MiniAiIntent; label: string; confidence: number }>;
  matchedLearnedExample: boolean;
}

export interface MiniAiLearnedExample {
  text: string;
  intent: MiniAiIntent;
  addedAt: string;
}

export interface AgentTraceStep {
  id: "language" | "mini_ai" | "catalog" | "guard" | "analyst";
  name: string;
  status: "ok" | "warn" | "idle";
  detail: string;
}

/**
 * 130+ haqiqiy o'zbek / sheva / kirill / ruscha savdo iboralaridan iborat boshlang'ich korpus
 */
const BASE_TRAINING_CORPUS: Array<{ intent: MiniAiIntent; samples: string[] }> = [
  {
    intent: "sale",
    samples: [
      "Abdulajonga 5 ta 1k paket qarzga",
      "Shukurali akaga 3 pachka tuxum naqd",
      "bir kirali paketdan beshta besh kilo",
      "Aziza opaga 2 blok vlajni click",
      "5 pachka 1k paket va 2.5 kg 1k paket",
      "3k paket 4 dona nasiyaga yoz",
      "oxirgidek qilib ber",
      "kechagidek 2 karobka bedana",
      "10k paketdan uchta naqdga",
      "mijozga 6 dona salat berildi",
      "20 ta lotok tuxum 50 ming chegirma bilan",
      "Дилмуродга бешта пакет қарзга",
      "5 штук пачка 1кг пакет",
      "pampersdan ikki blok qarzga",
      "1k paket besh kilo ikki pachka",
      "do'konga 4 ta chistol berdim",
      "yarim kilo paket va uchta rulon",
      "odatdagidek sotuv qil",
    ],
  },
  {
    intent: "expense_company",
    samples: [
      "benzin 50 ming ishxona rasxod",
      "gaz 80 ming quyildi",
      "metan 60 ming mashinaga",
      "propan 70 ming zapravka",
      "remont 150 ming zapchast",
      "moy almashtirdim 200 ming",
      "ustaxona 120 ming ishxona",
      "balon yamoq 30 ming",
      "parkovka 10 ming yo'lkira",
      "taksi 25 ming dastavkaga",
      "avtobus yo'lkira 15 ming",
      "mashina moyka 40 ming",
      "бeнзин 50 минг расход",
      "заправка 100 минг газ",
      "ishxona xarajat 90 ming",
      "ofis uchun qog'oz 35 ming",
      "solyarka 120 ming",
      "yoqilg'iga 65 ming ketdi",
    ],
  },
  {
    intent: "expense_personal",
    samples: [
      "abet 15 ming o'zim uchun",
      "obed 25 ming ovqat",
      "tushlik 30 ming shaxsiy",
      "choy 10 ming o'zimga",
      "somsa 18 ming yegulik",
      "osh 45 ming tushlikka",
      "kofe 20 ming o'zim uchun",
      "uyga 100 ming shaxsiy rasxod",
      "shaxsiy xarajat 50 ming",
      "nonushta 15 ming",
      "suv 8 ming o'zim",
      "обед 20 минг ўзим учун",
      "choypuli 10 ming",
    ],
  },
  {
    intent: "payment",
    samples: [
      "Abdulajon 500 ming berdi",
      "Shukurali 300 ming qarz to'ladi",
      "Aziza opa 200 ming click tashladi",
      "eski qarzdan 1 mln tushdi",
      "qarz to'lov 450 ming naqd",
      "Dilmurod 250 ming uzdi",
      "mijoz 150 ming karta orqali berdi",
      "qarzi uchun 600 ming oldim",
      "300 ming qarz yopildi",
      "перевод 200 минг тўлов",
      "oplata 500 ming",
      "payme orqali 100 ming tushdi",
    ],
  },
  {
    intent: "promise",
    samples: [
      "Abdulajon 3 kundan keyin pul beradi",
      "Shukurali ertaga to'laydi",
      "Aziza opa indinga va'da berdi",
      "1 haftadan keyin beraman dedi",
      "va'da sanasi 5 kundan keyin",
      "muddat 2026-12-31 gacha",
      "oylikda beradi dedi",
      "qachon beradi va'da qo'y",
      "bugun kechqurun to'laydi",
      "вада берди 3 кун",
    ],
  },
  {
    intent: "remind",
    samples: [
      "Abdulajonga qarz eslatma yubor",
      "Shukuraliga SMS yoz",
      "Aziza opaga telegram xabar tashla",
      "botdan eslatma yubor",
      "mijozga sms jo'nat: ertaga keling",
      "qarzdorga eslatib qo'y",
      "xabar yubor Telegram orqali",
      "смс юбор эслатма",
    ],
  },
  {
    intent: "price_update",
    samples: [
      "1k paket narxini 52 ming qil",
      "tuxum narxi 18 ming bo'ldi",
      "1k paket kg narxini 24 ming qil",
      "3k paket bahosini 8 mingga o'zgartir",
      "salat narxini 12 mingga ko'tar",
      "narxni tushir 45 ming qil",
      "цена 15000 қил",
      "yangi narx 55 ming",
    ],
  },
  {
    intent: "stock_in",
    samples: [
      "omborga 20 pachka 1k paket kirim",
      "skladga 50 ta tuxum keldi",
      "30 blok vlajni prixod",
      "yuk tushdi 100 dona bedana",
      "kirim qil 15 karobka salat",
      "olib keldim 40 ta chistol",
      "приход 20 пачка пакет",
      "omborga qo'sh 10 qop",
    ],
  },
  {
    intent: "return",
    samples: [
      "Abdulajondan 2 ta 1k paket vozvrat",
      "mijoz 3 pachka tuxum qaytardi",
      "brak 5 dona qaytgan",
      "qaytarib berdi 2 blok naqd",
      "возврат 3 та пакет",
      "buzilgan 1 ta salat qaytdi",
      "obmen 2 ta pampers",
    ],
  },
  {
    intent: "qa",
    samples: [
      "bugungi xulosa va maslahat ber",
      "bugungi kassa qancha",
      "menda qanaqa mahsulotlar bor",
      "shu haftada qancha savdo bo'ldi",
      "shu oy savdo tahlili",
      "kecha va bugun taqqoslash",
      "bugungi marshrut qayerga",
      "qaysi tovarlar tugayapti",
      "eng katta qarzdorlar kimlar",
      "50 ming dan 12 ta nechpul",
      "250 ming qo'sh 180 ming",
      "eng foydali tovar qaysi",
      "sotilmayotgan tovarlar bormi",
      "sovib qolgan do'konlar",
      "kim ko'p sotdi xodimlar reytingi",
      "telegram zakazlar nechta",
      "Abdulajon qancha qarzdor",
      "1k paket qancha qoldi",
      "ertaga qancha yuk olish kerak",
      "qarz xavfi kimda yuqori",
      "katalog va narxnomani ko'rsat",
    ],
  },
  {
    intent: "chat",
    samples: [
      "salom",
      "assalomu alaykum",
      "qalesiz ishlar yaxshimi",
      "rahmat katta",
      "baraka toping zor",
      "sen kimsan",
      "nima qila olasan",
      "yordam kerak",
      "sun'iy intellekt yaxshimi yoki agentlar",
      "ai yaxshimi yoki agent",
      "farqi nima agent va ai",
      "qanday ishlaysan",
      "o'zingni tanishtir",
    ],
  },
];

const MINI_AI_MEMORY_KEY = "savdopro_mini_ai_memory_v1";
const MINI_AI_AUTODATA_KEY = "savdopro_mini_ai_autodata_v1";
const MINI_AI_CLOUD_KEY = "savdopro_mini_ai_cloud_v1";
const MINI_AI_HARD_KEY = "savdopro_mini_ai_hard_v1";
const MINI_AI_LOG_KEY = "savdopro_mini_ai_log_v1";

export interface MiniAiHardPhrase {
  text: string;
  guessedIntent: MiniAiIntent;
  confidence: number;
  count: number;
  lastSeenAt: string;
}

export interface MiniAiSelfTrainLog {
  lastLocalTrainAt: string | null;
  lastLocalDateIso: string | null;
  lastCloudSyncAt: string | null;
  cloudVersion: string | null;
  autoSamplesCount: number;
  cloudSamplesCount: number;
  summary: string;
}

function readJsonArray<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonSafe(key: string, val: unknown): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(key, JSON.stringify(val));
    }
  } catch {}
}

export function loadAiSelfTrainLog(): MiniAiSelfTrainLog {
  const empty: MiniAiSelfTrainLog = {
    lastLocalTrainAt: null,
    lastLocalDateIso: null,
    lastCloudSyncAt: null,
    cloudVersion: null,
    autoSamplesCount: readJsonArray<MiniAiLearnedExample>(MINI_AI_AUTODATA_KEY).length,
    cloudSamplesCount: readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY).length,
    summary: "Hali qayta o'qitilmagan",
  };
  if (typeof window === "undefined") return empty;
  try {
    const raw = localStorage.getItem(MINI_AI_LOG_KEY);
    if (!raw) return empty;
    const p = JSON.parse(raw);
    return {
      ...empty,
      ...(p && typeof p === "object" ? p : {}),
      autoSamplesCount: readJsonArray<MiniAiLearnedExample>(MINI_AI_AUTODATA_KEY).length,
      cloudSamplesCount: readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY).length,
    };
  } catch {
    return empty;
  }
}

export function loadAiHardPhrases(): MiniAiHardPhrase[] {
  return readJsonArray<MiniAiHardPhrase>(MINI_AI_HARD_KEY);
}

export function recordAiHardPhrase(text: string, guessedIntent: MiniAiIntent, confidence: number): MiniAiHardPhrase[] {
  const clean = text.trim();
  if (clean.length < 4 || clean.length > 100) return loadAiHardPhrases();
  const norm = applyUzbekLexiconRepair(toLatin(clean)).toLowerCase().trim();
  if (!norm || norm.length < 4) return loadAiHardPhrases();
  // Already memorized? Skip
  const learned = loadMiniAiMemory();
  if (learned.some((x) => applyUzbekLexiconRepair(toLatin(x.text)).toLowerCase().trim() === norm)) {
    return loadAiHardPhrases();
  }
  const cur = loadAiHardPhrases();
  const existing = cur.find((h) => applyUzbekLexiconRepair(toLatin(h.text)).toLowerCase().trim() === norm);
  if (existing) {
    existing.count += 1;
    existing.lastSeenAt = new Date().toISOString();
    existing.guessedIntent = guessedIntent;
    existing.confidence = confidence;
  } else {
    cur.unshift({
      text: clean,
      guessedIntent,
      confidence,
      count: 1,
      lastSeenAt: new Date().toISOString(),
    });
  }
  const sliced = cur.sort((a, b) => b.count - a.count || b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, 15);
  writeJsonSafe(MINI_AI_HARD_KEY, sliced);
  return sliced;
}

export function dismissAiHardPhrase(text: string): MiniAiHardPhrase[] {
  const norm = applyUzbekLexiconRepair(toLatin(text)).toLowerCase().trim();
  const next = loadAiHardPhrases().filter(
    (h) => applyUzbekLexiconRepair(toLatin(h.text)).toLowerCase().trim() !== norm
  );
  writeJsonSafe(MINI_AI_HARD_KEY, next);
  return next;
}

function tokenizeForMiniAi(text: string): string[] {
  const clean = applyUzbekLexiconRepair(toLatin(text))
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];
  const rawWords = clean.split(" ").filter((w) => w.length >= 2);
  const features: string[] = [];
  for (const w of rawWords) {
    features.push(`w:${w}`);
    const stem = stemUzbekTradeWord(w);
    if (stem !== w) features.push(`s:${stem}`);
    // Lightweight char 3-grams for fuzzy dialect robustness
    if (w.length >= 4 && !/^\d+$/.test(w)) {
      for (let i = 0; i <= Math.min(w.length - 3, 6); i++) {
        features.push(`c:${w.slice(i, i + 3)}`);
      }
    }
  }
  return features;
}

export function loadMiniAiMemory(): MiniAiLearnedExample[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(MINI_AI_MEMORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveMiniAiMemory(items: MiniAiLearnedExample[]): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(MINI_AI_MEMORY_KEY, JSON.stringify(items.slice(0, 120)));
    }
  } catch {}
}

class MiniUzbekNaiveBayes {
  private docCounts = new Map<MiniAiIntent, number>();
  private tokenCounts = new Map<MiniAiIntent, Map<string, number>>();
  private totalTokens = new Map<MiniAiIntent, number>();
  private vocab = new Set<string>();
  private totalDocs = 0;
  private learnedList: MiniAiLearnedExample[] = [];

  constructor() {
    this.rebuild();
  }

  public rebuild(): void {
    this.docCounts.clear();
    this.tokenCounts.clear();
    this.totalTokens.clear();
    this.vocab.clear();
    this.totalDocs = 0;

    for (const group of BASE_TRAINING_CORPUS) {
      for (const s of group.samples) {
        this.trainSample(s, group.intent, 1);
      }
    }
    // Verified internet lexicon layer
    const cloudList = readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY);
    for (const ex of cloudList) {
      this.trainSample(ex.text, ex.intent, 1.5);
    }
    // Self-trained from real shop database layer
    const autoList = readJsonArray<MiniAiLearnedExample>(MINI_AI_AUTODATA_KEY);
    for (const ex of autoList) {
      this.trainSample(ex.text, ex.intent, 2);
    }
    // User-taught manual corrections (highest priority!)
    this.learnedList = loadMiniAiMemory();
    for (const ex of this.learnedList) {
      this.trainSample(ex.text, ex.intent, 3.5);
    }
  }

  private trainSample(text: string, intent: MiniAiIntent, weight: number): void {
    const feats = tokenizeForMiniAi(text);
    if (feats.length === 0) return;
    this.docCounts.set(intent, (this.docCounts.get(intent) ?? 0) + weight);
    this.totalDocs += weight;
    let map = this.tokenCounts.get(intent);
    if (!map) {
      map = new Map<string, number>();
      this.tokenCounts.set(intent, map);
    }
    let tot = this.totalTokens.get(intent) ?? 0;
    for (const f of feats) {
      const fWeight = f.startsWith("w:") ? weight * 1.4 : f.startsWith("s:") ? weight : weight * 0.45;
      map.set(f, (map.get(f) ?? 0) + fWeight);
      tot += fWeight;
      this.vocab.add(f);
    }
    this.totalTokens.set(intent, tot);
  }

  public predict(rawText: string): MiniAiPrediction {
    const normalized = applyUzbekLexiconRepair(toLatin(rawText)).toLowerCase().trim();
    const learnedHit = this.learnedList.find(
      (ex) => applyUzbekLexiconRepair(toLatin(ex.text)).toLowerCase().trim() === normalized && normalized.length >= 2
    );
    if (learnedHit) {
      return {
        intent: learnedHit.intent,
        label: MINI_AI_INTENT_LABELS[learnedHit.intent],
        confidence: 99,
        top3: [{ intent: learnedHit.intent, label: MINI_AI_INTENT_LABELS[learnedHit.intent], confidence: 99 }],
        matchedLearnedExample: true,
      };
    }

    const feats = tokenizeForMiniAi(rawText);
    const intents = Array.from(this.docCounts.keys());
    if (feats.length === 0 || intents.length === 0) {
      return {
        intent: "chat",
        label: MINI_AI_INTENT_LABELS.chat,
        confidence: 0,
        top3: [],
        matchedLearnedExample: false,
      };
    }

    const vocabSize = Math.max(1, this.vocab.size);
    const scores: Array<{ intent: MiniAiIntent; logP: number }> = [];
    for (const intent of intents) {
      const prior = (this.docCounts.get(intent) ?? 1) / Math.max(1, this.totalDocs);
      const tMap = this.tokenCounts.get(intent);
      const denom = (this.totalTokens.get(intent) ?? 0) + vocabSize;
      let logP = Math.log(prior);
      for (const f of feats) {
        const cnt = tMap?.get(f) ?? 0;
        const w = f.startsWith("w:") ? 1.35 : f.startsWith("s:") ? 1.0 : 0.4;
        logP += w * Math.log((cnt + 1) / denom);
      }
      scores.push({ intent, logP });
    }

    scores.sort((a, b) => b.logP - a.logP);
    const maxLog = scores[0].logP;
    const exps = scores.map((s) => Math.exp(Math.max(-40, s.logP - maxLog)));
    const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
    const top3 = scores.slice(0, 3).map((s, i) => ({
      intent: s.intent,
      label: MINI_AI_INTENT_LABELS[s.intent],
      confidence: Math.round((exps[i] / sumExp) * 100),
    }));

    return {
      intent: top3[0].intent,
      label: top3[0].label,
      confidence: Math.min(99, Math.max(1, top3[0].confidence)),
      top3,
      matchedLearnedExample: false,
    };
  }

  public teach(text: string, intent: MiniAiIntent): MiniAiLearnedExample[] {
    const clean = text.trim();
    if (clean.length < 2) return this.learnedList;
    const norm = applyUzbekLexiconRepair(toLatin(clean)).toLowerCase().trim();
    const next = this.learnedList.filter(
      (x) => applyUzbekLexiconRepair(toLatin(x.text)).toLowerCase().trim() !== norm
    );
    next.unshift({ text: clean, intent, addedAt: new Date().toISOString() });
    this.learnedList = next.slice(0, 120);
    saveMiniAiMemory(this.learnedList);
    this.rebuild();
    return this.learnedList;
  }

  public removeLearned(text: string): MiniAiLearnedExample[] {
    const next = this.learnedList.filter((x) => x.text !== text);
    this.learnedList = next;
    saveMiniAiMemory(this.learnedList);
    this.rebuild();
    return this.learnedList;
  }

  public mergeLearned(incoming: MiniAiLearnedExample[]): { items: MiniAiLearnedExample[]; added: number } {
    const validIntents = new Set<string>(Object.keys(MINI_AI_INTENT_LABELS));
    const existingNorms = new Set(
      this.learnedList.map((x) => applyUzbekLexiconRepair(toLatin(x.text)).toLowerCase().trim())
    );
    let added = 0;
    const merged = [...this.learnedList];
    for (const raw of incoming) {
      if (!raw || typeof raw.text !== "string" || !validIntents.has(String(raw.intent))) continue;
      const clean = raw.text.trim();
      if (clean.length < 2) continue;
      const norm = applyUzbekLexiconRepair(toLatin(clean)).toLowerCase().trim();
      if (existingNorms.has(norm)) continue;
      existingNorms.add(norm);
      merged.unshift({
        text: clean,
        intent: raw.intent as MiniAiIntent,
        addedAt: typeof raw.addedAt === "string" ? raw.addedAt : new Date().toISOString(),
      });
      added += 1;
    }
    this.learnedList = merged.slice(0, 120);
    saveMiniAiMemory(this.learnedList);
    this.rebuild();
    return { items: this.learnedList, added };
  }

  public getStats() {
    let baseSamples = 0;
    for (const g of BASE_TRAINING_CORPUS) baseSamples += g.samples.length;
    const autoSamples = readJsonArray<MiniAiLearnedExample>(MINI_AI_AUTODATA_KEY).length;
    const cloudSamples = readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY).length;
    const lex = getUzbekLexiconStats();
    return {
      intentClasses: BASE_TRAINING_CORPUS.length,
      baseSamples,
      autoSamples,
      cloudSamples,
      learnedSamples: this.learnedList.length,
      featureCount: this.vocab.size,
      ...lex,
    };
  }
}

let singletonMiniAi: MiniUzbekNaiveBayes | null = null;

export function getMiniUzbekAi(): MiniUzbekNaiveBayes {
  if (!singletonMiniAi) {
    singletonMiniAi = new MiniUzbekNaiveBayes();
  }
  return singletonMiniAi;
}

export function classifyUzbekWithMiniAi(text: string): MiniAiPrediction {
  return getMiniUzbekAi().predict(text);
}

export function teachMiniAiIntent(text: string, intent: MiniAiIntent): MiniAiLearnedExample[] {
  return getMiniUzbekAi().teach(text, intent);
}

export function forgetMiniAiIntent(text: string): MiniAiLearnedExample[] {
  return getMiniUzbekAi().removeLearned(text);
}

export function mergeMiniAiLearned(incoming: MiniAiLearnedExample[]): { items: MiniAiLearnedExample[]; added: number } {
  return getMiniUzbekAi().mergeLearned(incoming);
}

export interface AiBrainShareBundle {
  version: 1;
  exportedAt: string;
  aliases: Array<{ alias: string; productId: string; productName: string }>;
  learnedExamples: MiniAiLearnedExample[];
}

export function parseAiBrainShareBundle(rawJson: string): AiBrainShareBundle | null {
  try {
    const data = JSON.parse((rawJson || "").trim());
    if (!data || typeof data !== "object") return null;
    const aliases = Array.isArray(data.aliases)
      ? data.aliases.filter(
          (a: unknown): a is { alias: string; productId: string; productName: string } =>
            Boolean(a && typeof a === "object" && typeof (a as { alias?: unknown }).alias === "string" && typeof (a as { productName?: unknown }).productName === "string")
        )
      : [];
    const learnedExamples = Array.isArray(data.learnedExamples)
      ? data.learnedExamples.filter(
          (e: unknown): e is MiniAiLearnedExample =>
            Boolean(e && typeof e === "object" && typeof (e as { text?: unknown }).text === "string" && typeof (e as { intent?: unknown }).intent === "string")
        )
      : [];
    if (aliases.length === 0 && learnedExamples.length === 0) return null;
    return {
      version: 1,
      exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : new Date().toISOString(),
      aliases,
      learnedExamples,
    };
  } catch {
    return null;
  }
}

export function getMiniAiStats() {
  return getMiniUzbekAi().getStats();
}

/**
 * Real telefon bazasidan (mahsulot, mijoz, sotuv, rasxod, to'lov, vozvrat, Telegram buyurtma)
 * avtomatik namuna tuzib Kichik AI ni qayta o'qitadi (100% oflayn va xavfsiz).
 */
export function retrainMiniAiFromShopData(params: {
  products: Array<{ name: string; deleted_at?: string | null; unit?: string | null }>;
  customers: Array<{ name: string; deleted_at?: string | null }>;
  expenses: Array<{ scope: "company" | "personal"; category?: string | null; note?: string | null; amount?: number; deleted_at?: string | null }>;
  sales: Array<{ customer_name?: string | null; items?: Array<{ product_name?: string | null }>; status?: string; deleted_at?: string | null }>;
  payments: Array<{ customer_name?: string | null; method?: string | null; note?: string | null; deleted_at?: string | null }>;
  returns: Array<{ customer_name?: string | null; note?: string | null; deleted_at?: string | null }>;
  todayIso: string;
}): { added: number; totalAuto: number; featureCount: number; summary: string } {
  const autoSamples: MiniAiLearnedExample[] = [];
  const seen = new Set<string>();
  const now = new Date().toISOString();

  const pushSample = (text: string, intent: MiniAiIntent) => {
    const clean = text.trim();
    if (clean.length < 4 || clean.length > 90) return;
    const norm = applyUzbekLexiconRepair(toLatin(clean)).toLowerCase().trim();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    autoSamples.push({ text: clean, intent, addedAt: now });
  };

  // Real mahsulotlardan sotuv / kirim / narx / vozvrat / savol namunalari
  const activeProds = params.products.filter((p) => !p.deleted_at && p.name.trim().length >= 2).slice(0, 20);
  for (const p of activeProds) {
    const unit = (p.unit || "pachka").trim();
    pushSample(`${p.name} 5 ${unit} qarzga`, "sale");
    pushSample(`${p.name} 2 kg naqd`, "sale");
    pushSample(`omborga 20 ${unit} ${p.name} kirim`, "stock_in");
    pushSample(`${p.name} narxini 50 ming qil`, "price_update");
    pushSample(`${p.name} qancha qoldi`, "qa");
  }

  // Real mijozlardan sotuv / to'lov / va'da / eslatma / profil namunalari
  const activeCusts = params.customers.filter((c) => !c.deleted_at && c.name.trim().length >= 3).slice(0, 15);
  for (const c of activeCusts) {
    pushSample(`${c.name}ga oxirgidek`, "sale");
    pushSample(`${c.name} 200 ming berdi`, "payment");
    pushSample(`${c.name}ga qarz eslatma yubor`, "remind");
    pushSample(`${c.name} 3 kundan keyin pul beradi`, "promise");
    pushSample(`${c.name} qancha qarzdor`, "qa");
  }

  // Haqiqiy rasxod yozuvlaridan (eng qimmatli real foydalanuvchi uslubi!)
  for (const e of params.expenses.filter((x) => !x.deleted_at).slice(0, 30)) {
    const label = (e.note || e.category || "").trim();
    if (label.length >= 3) {
      pushSample(label, e.scope === "company" ? "expense_company" : "expense_personal");
    }
  }

  // Haqiqiy to'lov va vozvrat yozuvlari
  for (const p of params.payments.filter((x) => !x.deleted_at && x.customer_name).slice(0, 15)) {
    pushSample(`${p.customer_name} ${p.method === "click" ? "click" : "naqd"} tolov berdi`, "payment");
  }
  for (const r of params.returns.filter((x) => !x.deleted_at && x.customer_name).slice(0, 10)) {
    pushSample(`${r.customer_name}dan vozvrat qaytdi`, "return");
  }

  const prevAuto = readJsonArray<MiniAiLearnedExample>(MINI_AI_AUTODATA_KEY);
  const capped = autoSamples.slice(0, 120);
  writeJsonSafe(MINI_AI_AUTODATA_KEY, capped);
  const ai = getMiniUzbekAi();
  ai.rebuild();
  const stats = ai.getStats();
  const added = Math.max(0, capped.length - prevAuto.length);
  const summary = `Bazadan ${capped.length} ta real namuna bilan qayta o'qitildi (${stats.featureCount} belgi).`;
  const prevLog = loadAiSelfTrainLog();
  writeJsonSafe(MINI_AI_LOG_KEY, {
    ...prevLog,
    lastLocalTrainAt: now,
    lastLocalDateIso: params.todayIso,
    autoSamplesCount: capped.length,
    summary,
  } satisfies MiniAiSelfTrainLog);

  return { added, totalAuto: capped.length, featureCount: stats.featureCount, summary };
}

const CLOUD_LEXICON_URLS = [
  `${typeof import.meta !== "undefined" && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : "/"}ai-lexicon-update.json`,
  "https://muzaffarzed.github.io/savdopro/ai-lexicon-update.json",
];

/**
 * Tasdiqlangan (schema tekshirilgan) internet lug'atini yuklab Kichik AI ni kuchaytiradi.
 * Tasodifiy saytlarni qidirmaydi — faqat SavdoPro ning o'z xavfsiz korpusidan oladi.
 */
export async function syncCuratedAiFromInternet(): Promise<{
  ok: boolean;
  version?: string;
  added: number;
  totalCloud: number;
  message: string;
}> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      ok: false,
      added: 0,
      totalCloud: readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY).length,
      message: "Internet ulanmagan — oflayn rejimda bazadan o'qitish ishlayveradi.",
    };
  }

  const validIntents = new Set<string>(Object.keys(MINI_AI_INTENT_LABELS));
  for (const url of CLOUD_LEXICON_URLS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store", signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        version?: string;
        releaseNotes?: string;
        examples?: Array<{ text?: string; intent?: string }>;
      };
      if (!data || !Array.isArray(data.examples)) continue;

      const existing = readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY);
      const seen = new Set(existing.map((x) => applyUzbekLexiconRepair(toLatin(x.text)).toLowerCase().trim()));
      const now = new Date().toISOString();
      let added = 0;
      const merged = [...existing];
      for (const ex of data.examples) {
        if (!ex || typeof ex.text !== "string" || !validIntents.has(String(ex.intent))) continue;
        const clean = ex.text.trim();
        const norm = applyUzbekLexiconRepair(toLatin(clean)).toLowerCase().trim();
        if (clean.length < 4 || seen.has(norm)) continue;
        seen.add(norm);
        merged.push({ text: clean, intent: ex.intent as MiniAiIntent, addedAt: now });
        added += 1;
      }
      const capped = merged.slice(0, 150);
      writeJsonSafe(MINI_AI_CLOUD_KEY, capped);
      getMiniUzbekAi().rebuild();
      const prevLog = loadAiSelfTrainLog();
      writeJsonSafe(MINI_AI_LOG_KEY, {
        ...prevLog,
        lastCloudSyncAt: now,
        cloudVersion: data.version || prevLog.cloudVersion,
        cloudSamplesCount: capped.length,
        summary: `Internet lug'at (${data.version || "yangi"}): +${added} ta tasdiqlangan ibora.`,
      } satisfies MiniAiSelfTrainLog);

      return {
        ok: true,
        version: data.version,
        added,
        totalCloud: capped.length,
        message:
          added > 0
            ? `Internetdan +${added} ta yangi ibora yuklandi va AI qayta o'qitildi!`
            : `AI lug'ati eng yangi holatda (${data.version || "ok"}, ${capped.length} ta ibora).`,
      };
    } catch {
      continue;
    }
  }

  return {
    ok: false,
    added: 0,
    totalCloud: readJsonArray<MiniAiLearnedExample>(MINI_AI_CLOUD_KEY).length,
    message: "Tasdiqlangan internet lug'atiga ulanib bo'lmadi (keyinroq urinib ko'ring).",
  };
}

export function buildAgentTrace(params: {
  rawText: string;
  repairedText: string;
  prediction: MiniAiPrediction;
  customerName?: string | null;
  itemCount?: number;
  warningsCount?: number;
  mode: "sale" | "expense" | "payment" | "promise" | "remind" | "price_update" | "stock_in" | "return" | "unknown";
}): AgentTraceStep[] {
  const normalizedChanged =
    params.rawText.trim().toLowerCase() !== params.repairedText.trim().toLowerCase();
  return [
    {
      id: "language",
      name: "Til",
      status: "ok",
      detail: normalizedChanged ? "Sheva/STT tozalandi" : "Matn tayyor",
    },
    {
      id: "mini_ai",
      name: "Kichik AI",
      status: params.prediction.confidence >= 45 ? "ok" : "warn",
      detail: `${params.prediction.label} (${params.prediction.confidence}%)`,
    },
    {
      id: "catalog",
      name: "Katalog",
      status:
        params.mode === "sale" && (params.itemCount ?? 0) === 0
          ? "warn"
          : params.mode === "unknown"
            ? "warn"
            : "ok",
      detail:
        params.mode === "sale"
          ? `${params.customerName || "Mijoz yo'q"} · ${params.itemCount ?? 0} xil`
          : params.mode === "unknown"
            ? "Aniqlanmadi"
            : params.customerName || "Topildi",
    },
    {
      id: "guard",
      name: "Nazorat",
      status: (params.warningsCount ?? 0) > 0 ? "warn" : "ok",
      detail: (params.warningsCount ?? 0) > 0 ? `${params.warningsCount} ogohlantirish` : "Aniq hisob",
    },
  ];
}
