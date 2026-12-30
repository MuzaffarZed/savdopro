// SavdoPro Enterprise - Aqlli, Tezkor va Laglarsiz Qidiruv Mexanizmi
// Lotin <-> Kirill transliteratsiyasi va Telefon normallashtirish
// Dasturchi: MuzaffarZed

const LAT_TO_CYR_MAP: Record<string, string> = {
  "sh": "ш", "ch": "ч", "yo": "ё", "yu": "ю", "ya": "я", "ye": "е",
  "o'": "ў", "o`": "ў", "g'": "ғ", "g`": "ғ",
  "a": "а", "b": "б", "d": "д", "e": "е", "f": "ф", "g": "г", "h": "ҳ",
  "i": "и", "j": "ж", "k": "к", "l": "л", "m": "м", "n": "н", "o": "о",
  "p": "п", "q": "қ", "r": "р", "s": "с", "t": "т", "u": "у", "v": "в",
  "x": "х", "y": "й", "z": "з", "'": "ъ", "`": "ъ"
};

const CYR_TO_LAT_MAP: Record<string, string> = {
  "ш": "sh", "ч": "ch", "ё": "yo", "ю": "yu", "я": "ya", "е": "e",
  "ў": "o'", "ғ": "g'", "қ": "q", "ҳ": "h",
  "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "ж": "j", "з": "z",
  "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o",
  "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "x",
  "ц": "ts", "э": "e", "ы": "i", "ъ": "'", "ь": ""
};

const CYR_DISPLAY_PAIRS: Array<[string, string]> = [
  ["Ш", "Sh"], ["Щ", "Sh"], ["Ч", "Ch"], ["Ё", "Yo"], ["Ю", "Yu"], ["Я", "Ya"], ["Ц", "Ts"],
  ["Ў", "O'"], ["Ғ", "G'"], ["Қ", "Q"], ["Ҳ", "H"],
  ["ш", "sh"], ["щ", "sh"], ["ч", "ch"], ["ё", "yo"], ["ю", "yu"], ["я", "ya"], ["ц", "ts"],
  ["ў", "o'"], ["ғ", "g'"], ["қ", "q"], ["ҳ", "h"],
  ["А", "A"], ["Б", "B"], ["В", "V"], ["Г", "G"], ["Д", "D"], ["Е", "E"], ["Ж", "J"], ["З", "Z"],
  ["И", "I"], ["Й", "Y"], ["К", "K"], ["Л", "L"], ["М", "M"], ["Н", "N"], ["О", "O"], ["П", "P"],
  ["Р", "R"], ["С", "S"], ["Т", "T"], ["У", "U"], ["Ф", "F"], ["Х", "X"], ["Э", "E"], ["Ы", "I"],
  ["Ъ", "'"], ["Ь", ""],
  ["а", "a"], ["б", "b"], ["в", "v"], ["г", "g"], ["д", "d"], ["е", "e"], ["ж", "j"], ["з", "z"],
  ["и", "i"], ["й", "y"], ["к", "k"], ["л", "l"], ["м", "m"], ["н", "n"], ["о", "o"], ["п", "p"],
  ["р", "r"], ["с", "s"], ["т", "t"], ["у", "u"], ["ф", "f"], ["х", "x"], ["э", "e"], ["ы", "i"],
  ["ъ", "'"], ["ь", ""],
];

/**
 * Katta-kichik harflarni saqlagan holda Kirill matnni Lotin (o'zbek) yozuviga o'giradi.
 * PDF eksport va standart shriftlarda xatosiz chiqishi uchun ishlatiladi.
 */
export function cyrillicToLatinDisplay(text: string): string {
  if (!text) return "";
  let out = "";
  const map = new Map(CYR_DISPLAY_PAIRS);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    out += map.get(ch) ?? ch;
  }
  return out;
}

/**
 * Lotin yozuvidagi matnni Kirillga o'giradi
 */
export function toCyrillic(text: string): string {
  if (!text) return "";
  let res = text.toLowerCase();
  
  // Avval 2 harfli kombinatsiyalar
  for (const [lat, cyr] of [
    ["sh", "ш"], ["ch", "ч"], ["yo", "ё"], ["yu", "ю"], ["ya", "я"], ["ye", "е"],
    ["o'", "ў"], ["o`", "ў"], ["g'", "ғ"], ["g`", "ғ"]
  ]) {
    res = res.replaceAll(lat, cyr);
  }
  
  // Qolgan yakka harflar
  let out = "";
  for (let i = 0; i < res.length; i++) {
    const char = res[i];
    out += LAT_TO_CYR_MAP[char] || char;
  }
  return out;
}

/**
 * Kirill yozuvidagi matnni Lotinga o'giradi
 */
export function toLatin(text: string): string {
  if (!text) return "";
  let res = text.toLowerCase();
  let out = "";
  for (let i = 0; i < res.length; i++) {
    const char = res[i];
    out += CYR_TO_LAT_MAP[char] || char;
  }
  return out;
}

/**
 * Yuqori samarali (High Performance) qidiruv tekshiruvchisi.
 * Query'ni bir marta normallashtirib, minglab tovarlar bo'yicha laglarsiz tekshiradi.
 */
export interface SearchMatcher {
  (target: string | null | undefined): boolean;
}

export function createSearchMatcher(query: string): SearchMatcher {
  if (!query || !query.trim()) {
    return () => true;
  }

  const q = query.trim().toLowerCase();
  const qCyr = toCyrillic(q);
  const qLat = toLatin(q);
  const qPhone = normalizePhone(q);

  // Bir nechta variantlarni to'plab olamiz
  const searchVariants = Array.from(new Set([q, qCyr, qLat])).filter((v) => v.length > 0);

  return (target: string | null | undefined): boolean => {
    if (!target) return false;
    const t = target.toLowerCase();

    // 1. To'g'ridan-to'g'ri substring tekshiruvi (eng tezkor)
    for (const v of searchVariants) {
      if (t.includes(v)) return true;
    }

    // 2. Agar telefon raqami kiritilgan bo'lsa
    if (qPhone && qPhone.length >= 2) {
      const tPhone = normalizePhone(t);
      if (tPhone && tPhone.includes(qPhone)) return true;
    }

    // 3. Chuqur transliteratsiya tekshiruvi
    const tLat = toLatin(t);
    for (const v of searchVariants) {
      if (tLat.includes(v)) return true;
    }

    const tCyr = toCyrillic(t);
    for (const v of searchVariants) {
      if (tCyr.includes(v)) return true;
    }

    return false;
  };
}

/**
 * Ikki tilli (Lotin & Kirill) aqlli qidiruv (oddiy chaqiruvlar uchun)
 */
export function smartSearchMatch(target: string | null | undefined, query: string): boolean {
  if (!query || !query.trim()) return true;
  if (!target) return false;
  const matcher = createSearchMatcher(query);
  return matcher(target);
}

/**
 * Telefon raqamini faqat raqamlarga keltirish (+998, qavs, probel va defislarni olib tashlaydi)
 */
export function normalizePhone(phone: string | null | undefined): string {
  if (!phone) return "";
  return phone.replace(/\D/g, "");
}

/**
 * Telefon raqami bo'yicha qidiruv
 */
export function matchPhone(targetPhone: string | null | undefined, query: string): boolean {
  if (!query || !query.trim()) return true;
  if (!targetPhone) return false;

  const cleanQuery = normalizePhone(query);
  if (!cleanQuery) return false;

  const cleanTarget = normalizePhone(targetPhone);
  return cleanTarget.includes(cleanQuery);
}

/**
 * O'zbekcha fonetik va imlo xatolariga chidamli normalizatsiya
 * Masalan: "Abdullajon" <-> "Abdulajon", "Xurshid" <-> "Hurshid", "Qobil" <-> "Kobil"
 */
export function toUzbekPhoneticKey(text: string): string {
  if (!text) return "";
  let s = toLatin(text).toLowerCase();
  // O'zbekcha maxsus apostroflar va diakritiklarni tozalash
  s = s
    .replace(/['‘’`ʼʻ]/g, "")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/x/g, "h")
    .replace(/q/g, "k")
    .replace(/f/g, "p")
    .replace(/w/g, "v")
    // Takroriy harflarni qisqartirish: ll -> l, ff -> f, ss -> s
    .replace(/(.)\1+/g, "$1");
  return s;
}

function boundedEditDistance(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      // Qo'shni harflar almashib ketishi (transpozitsiya): masalan "abdulaljon"
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        val = Math.min(val, prev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  if (needle.length < 3 || haystack.length < needle.length) return false;
  if (haystack.length > needle.length * 2.2 + 2) return false;
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++;
  }
  return ni === needle.length;
}

function tokenizeNormalized(text: string): string[] {
  return toLatin(text)
    .toLowerCase()
    .replace(/['‘’`ʼʻ]/g, "")
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
}

function scoreTokenAgainstWord(tokenLatin: string, tokenPhon: string, wordLatin: string, wordPhon: string): number {
  if (!tokenLatin || !wordLatin) return 0;
  if (wordLatin === tokenLatin) return 100;
  if (wordLatin.startsWith(tokenLatin)) return 88;
  if (tokenLatin.length >= 2 && wordLatin.includes(tokenLatin)) return 74;

  // Fonetik va qo'sh harf mosligi ("abdullajon" <-> "abdulajon", "xurshid" <-> "hurshid")
  if (tokenPhon.length >= 2) {
    if (wordPhon === tokenPhon) return 82;
    if (wordPhon.startsWith(tokenPhon)) return 72;
    if (wordPhon.includes(tokenPhon)) return 64;
  }

  // Birinchi harfi mos bo'lib qisqa imlo xatosi yoki tushib qolgan harf ("sitafor" <-> "svetafor")
  if (tokenPhon.length >= 3) {
    if (isOrderedSubsequence(tokenPhon, wordPhon)) return 56;
    const maxDist = tokenPhon.length >= 6 ? 2 : 1;
    const dist = boundedEditDistance(tokenPhon, wordPhon, maxDist);
    if (dist <= maxDist) {
      return Math.max(42, 66 - dist * 12);
    }
    // Boshidagi qism bilan solishtirish (uzun so'zning prefiksida xato bo'lsa)
    if (wordPhon.length > tokenPhon.length + 1) {
      const prefix = wordPhon.slice(0, tokenPhon.length);
      const prefDist = boundedEditDistance(tokenPhon, prefix, 1);
      if (prefDist <= 1) return 52;
    }
  }
  return 0;
}

export interface SmartSearchHit<T> {
  item: T;
  score: number;
  matchedIn: Array<"name" | "phone" | "address">;
}

export interface SearchableCustomerLike {
  name: string;
  phone?: string | null;
  address?: string | null;
  balance?: number | null;
}

/**
 * YouTube / Google uslubidagi aqlli mijoz qidiruvi:
 * - So'zlar tartibi ahamiyatsiz ("sitafor shukurali" -> "Shukurali aka zafar sitafor")
 * - Lotin/Kirill va o'zbekcha talaffuz/xato bag'rikengligi ("abdullajon", "hurshid", "sitafor")
 * - Telefon raqami va manzil bo'yicha birga qidirish
 * - Natijalarni eng yaqinligiga qarab saralash (Relevance ranking)
 */
export function rankCustomersSmart<T extends SearchableCustomerLike>(
  items: T[],
  query: string
): Array<SmartSearchHit<T>> {
  const raw = (query || "").trim();
  if (!raw) {
    return items.map((item) => ({ item, score: 0, matchedIn: [] }));
  }

  const queryLatin = toLatin(raw).toLowerCase().replace(/['‘’`ʼʻ]/g, "");
  const queryPhon = toUzbekPhoneticKey(raw);
  const queryDigits = normalizePhone(raw);
  const tokens = tokenizeNormalized(raw);

  if (tokens.length === 0 && !queryDigits) {
    return items.map((item) => ({ item, score: 0, matchedIn: [] }));
  }

  const tokenPairs = tokens.map((t) => ({
    latin: t,
    phon: toUzbekPhoneticKey(t),
    digitsOnly: /^\d+$/.test(t),
  }));

  const hits: Array<SmartSearchHit<T>> = [];

  for (const item of items) {
    const nameStr = item.name || "";
    const addrStr = item.address || "";
    const phoneStr = item.phone || "";

    const nameLatin = toLatin(nameStr).toLowerCase().replace(/['‘’`ʼʻ]/g, "");
    const namePhon = toUzbekPhoneticKey(nameStr);
    const nameWords = tokenizeNormalized(nameStr).map((w) => ({
      latin: w,
      phon: toUzbekPhoneticKey(w),
    }));

    const addrWords = tokenizeNormalized(addrStr).map((w) => ({
      latin: w,
      phon: toUzbekPhoneticKey(w),
    }));

    const cleanTargetPhone = normalizePhone(phoneStr);

    let totalScore = 0;
    let matchedTokenCount = 0;
    const matchedFields = new Set<"name" | "phone" | "address">();

    // To'liq ibora boshi yoki aniq qism bonusi
    if (nameLatin === queryLatin) {
      totalScore += 420;
      matchedFields.add("name");
    } else if (nameLatin.startsWith(queryLatin)) {
      totalScore += 280;
      matchedFields.add("name");
    } else if (queryLatin.length >= 2 && nameLatin.includes(queryLatin)) {
      totalScore += 160;
      matchedFields.add("name");
    } else if (queryPhon.length >= 3 && namePhon.includes(queryPhon)) {
      totalScore += 120;
      matchedFields.add("name");
    }

    // Raqamli telefon mosligi bonusi
    if (queryDigits.length >= 3 && cleanTargetPhone.includes(queryDigits)) {
      totalScore += cleanTargetPhone.endsWith(queryDigits) ? 240 : 185;
      matchedFields.add("phone");
    }

    // Har bir qidiruv so'zini alohida tekshirish (tartibsiz va fonetik)
    for (const tok of tokenPairs) {
      let bestTokScore = 0;
      let tokField: "name" | "phone" | "address" | null = null;

      for (const nw of nameWords) {
        const s = scoreTokenAgainstWord(tok.latin, tok.phon, nw.latin, nw.phon);
        if (s > bestTokScore) {
          bestTokScore = s;
          tokField = "name";
        }
      }

      // Manzil bo'yicha tekshirish (biroz pastroq vazn, lekin to'liq topadi)
      for (const aw of addrWords) {
        const s = scoreTokenAgainstWord(tok.latin, tok.phon, aw.latin, aw.phon) * 0.85;
        if (s > bestTokScore) {
          bestTokScore = s;
          tokField = "address";
        }
      }

      // Telefon raqamining bo'lagi sifatida ("94", "393", "0519")
      if (tok.digitsOnly && tok.latin.length >= 2 && cleanTargetPhone.includes(tok.latin)) {
        const phoneScore = cleanTargetPhone.endsWith(tok.latin) ? 95 : 80;
        if (phoneScore > bestTokScore) {
          bestTokScore = phoneScore;
          tokField = "phone";
        }
      }

      if (bestTokScore >= 38 && tokField) {
        matchedTokenCount++;
        totalScore += bestTokScore;
        matchedFields.add(tokField);
      }
    }

    const minRequired = tokenPairs.length <= 2 ? tokenPairs.length : Math.max(2, tokenPairs.length - 1);
    const matchesAllRequired = tokenPairs.length === 0 ? matchedFields.size > 0 : matchedTokenCount >= minRequired;

    if (matchesAllRequired && totalScore > 0) {
      if (matchedTokenCount === tokenPairs.length && tokenPairs.length > 0) {
        totalScore += 90; // Barcha so'zlar topilgan bo'lsa ustuvorlik
      }
      // Teng ball bo'lganda qarzdor/faol mijoz ozgina ustunroq ko'rinsin
      const bal = Number(item.balance || 0);
      if (bal > 0) totalScore += 2;
      hits.push({
        item,
        score: totalScore,
        matchedIn: Array.from(matchedFields),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return hits;
}

export interface SearchHighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Qidirilgan so'zlarni mijoz ismi yoki manzilida xavfsiz sariq/ko'k ajratib ko'rsatish uchun bo'laklaydi
 */
export function getSearchHighlightSegments(
  text: string | null | undefined,
  query: string
): SearchHighlightSegment[] {
  const src = text || "";
  if (!src) return [];
  const rawTokens = tokenizeNormalized(query).filter((t) => t.length >= 2);
  if (rawTokens.length === 0) return [{ text: src, match: false }];

  // Har bir belgi uchun moslik maskasini tuzamiz (Lotin/Kirill indeks mosligi 1:1 yoki yaqin)
  const latinSrc = toLatin(src).toLowerCase();
  const mask = new Array<boolean>(src.length).fill(false);

  // Matn uzunligi Lotindan farq qilsa (Masalan "Ш"->"Sh"), so'z darajasida ajratish xavfsizroq
  if (latinSrc.length === src.length) {
    for (const tok of rawTokens) {
      let start = 0;
      while (start < latinSrc.length) {
        const idx = latinSrc.indexOf(tok, start);
        if (idx === -1) break;
        for (let k = idx; k < idx + tok.length && k < mask.length; k++) mask[k] = true;
        start = idx + tok.length;
      }
    }
  } else {
    // Kirill/apostrofli matnda so'zlarga bo'lib ajratish
    const parts = src.split(/(\s+)/);
    return parts
      .filter((p) => p.length > 0)
      .map((part) => {
        if (/^\s+$/.test(part)) return { text: part, match: false };
        const partLat = toLatin(part).toLowerCase().replace(/['‘’`ʼʻ]/g, "");
        const partPhon = toUzbekPhoneticKey(part);
        const isHit = rawTokens.some(
          (tok) => partLat.includes(tok) || partPhon.includes(toUzbekPhoneticKey(tok))
        );
        return { text: part, match: isHit };
      });
  }

  // Maskadan bo'laklarga yig'ish
  const out: SearchHighlightSegment[] = [];
  let buf = "";
  let curState = mask[0] ?? false;
  for (let i = 0; i < src.length; i++) {
    if (mask[i] !== curState) {
      if (buf) out.push({ text: buf, match: curState });
      buf = src[i];
      curState = mask[i];
    } else {
      buf += src[i];
    }
  }
  if (buf) out.push({ text: buf, match: curState });
  return out;
}
