/**
 * SavdoPro Katta O'zbek Savdo Lug'ati, Sheva & STT Normalizator (100% Oflayn, ~0 KB tarmoq)
 * Vodiy / Toshkent / Samarqand shevalari, Google Voice / Samsung STT xatolari,
 * ruscha-o'zbekcha aralash savdo atamalari, og'zaki sonlar va qo'shimcha kesuvchi (stemmer).
 * Dasturchi: MuzaffarZed
 */

import { toLatin } from "./search-utils";

/**
 * Og'zaki va yozma sonlar (o'zbek adabiy, sheva xatolari, kirill translit va ruscha raqamlar)
 */
export const UZBEK_EXTENDED_WORD_NUMBERS: Record<string, number> = {
  // 0
  nol: 0, nolga: 0, no: 0,
  // 1
  bir: 1, bitta: 1, bita: 1, bittadan: 1, bitadan: 1, birta: 1, birdan: 1, yakka: 1, odin: 1, adin: 1,
  // 2
  ikki: 2, ikkita: 2, ikta: 2, ikkitadan: 2, iktadan: 2, ikov: 2, juft: 2, dva: 2, dvet: 2,
  // 3
  uch: 3, uchta: 3, ushta: 3, ush: 3, uchtadan: 3, ushtadan: 3, tri: 3,
  // 4
  tort: 4, tortta: 4, torta: 4, torttadan: 4, tortadan: 4, chetire: 4, chetiri: 4,
  // 5
  besh: 5, beshta: 5, beshtadan: 5, beshdan: 5, pyat: 5,
  // 6
  olti: 6, oltita: 6, otita: 6, oti: 6, oltitadan: 6, otitadan: 6, shest: 6,
  // 7
  yetti: 7, yettita: 7, yetita: 7, yeti: 7, yettitadan: 7, yetitadan: 7, sem: 7,
  // 8
  sakkiz: 8, sakkizta: 8, sakiz: 8, sakizta: 8, sakkiztadan: 8, vosem: 8,
  // 9
  toqqiz: 9, toqqizta: 9, toqiz: 9, toqizta: 9, toqqiztadan: 9, devyat: 9,
  // 10-19
  on: 10, onta: 10, ontadan: 10, desyat: 10, desit: 10,
  onbir: 11, onbirta: 11, odinnadsat: 11,
  onikki: 12, onikkita: 12, onikta: 12, dyujina: 12, dyujin: 12, dvenadsat: 12,
  onuch: 13, onuchta: 13, onushta: 13,
  ontort: 14, ontortta: 14, ontorta: 14,
  onbesh: 15, onbeshta: 15, pyatnadsat: 15,
  onolti: 16, onoltita: 16,
  onyetti: 17, onyettita: 17,
  onsakkiz: 18, onsakkizta: 18,
  ontoqqiz: 19, ontoqqizta: 19,
  // 20-90
  yigirma: 20, yigirmata: 20, igirma: 20, igirmata: 20, dvadsat: 20,
  yigirmabesh: 25, yigirmabeshta: 25,
  ottiz: 30, ottizta: 30, otiz: 30, otizta: 30, tridsat: 30,
  qirq: 40, qirqta: 40, qiriq: 40, qiriqta: 40, sorok: 40,
  ellik: 50, ellikta: 50, elik: 50, elikta: 50, pyatdesyat: 50, polsotni: 50,
  oltmish: 60, oltmishta: 60, otmish: 60, otmishta: 60,
  yetmish: 70, yetmishta: 70, yetimish: 70,
  sakson: 80, saksonta: 80, saksan: 80,
  toqson: 90, toqsonta: 90, toqsan: 90,
  // 100+
  yuz: 100, yuzta: 100, sto: 100, sotnya: 100,
  ikkiyuz: 200, uchyuz: 300, tortyuz: 400, beshyuz: 500,
};

/**
 * O'lchov birliklari sinonim lug'ati (o'zbek + sheva + ruscha + STT xatolari)
 */
export const UNIT_SYNONYM_MAP: Record<string, string> = {
  // kg
  kg: "kg", kilo: "kg", kilogram: "kg", kilogramm: "kg", kilodan: "kg", kiloni: "kg",
  kilogramdan: "kg", kilogrammdan: "kg", kilaga: "kg", kiledan: "kg", kira: "kg",
  kiradan: "kg", kil: "kg", kgs: "kg",
  // pachka
  pachka: "pachka", pach: "pachka", pochka: "pachka", pachkadan: "pachka", pachkani: "pachka",
  pachkalar: "pachka", pachkada: "pachka", pack: "pachka", upakovka: "pachka", upakovkadan: "pachka",
  pashka: "pachka", pochkadan: "pachka", pachkasidan: "pachka", pachkasi: "pachka",
  // dona
  dona: "dona", donadan: "dona", donani: "dona", donalar: "dona", donaga: "dona",
  sht: "dona", shtuk: "dona", shtuka: "dona", shtukdan: "dona", stuk: "dona",
  ta: "dona", lotok: "dona", fleyta: "dona", flayta: "dona", lotokdan: "dona", fleytadan: "dona",
  // blok / karobka / yashik
  blok: "blok", blokdan: "blok", blokni: "blok", blokka: "blok",
  karobka: "blok", korobka: "blok", quti: "blok", karopka: "blok", yashik: "blok",
  karobkadan: "blok", korobkadan: "blok", yashikdan: "blok", qutidan: "blok",
  // qop / litr / rulon
  qop: "qop", qopdan: "qop", meshok: "qop", meshokdan: "qop", mishok: "qop",
  litr: "litr", liter: "litr", litrdan: "litr",
  rulon: "rulon", rolon: "rulon", rulondan: "rulon",
  bant: "dona", boylam: "dona", boglam: "dona",
};

/**
 * Google Voice / Samsung STT va sheva/xato yozilgan so'zlar lug'ati (kanonik shaklga o'girish)
 */
export const STT_WORD_REPLACEMENTS: Array<[RegExp, string]> = [
  // Tovar nomlari va qadoqlar
  [/\b(pakit|pakyet|poket|pokit|paketlar|paketdan|paketni|paketga|paketi|paketin|paketcha|pakyetdan|pake|pakettan|pakt)\b/gi, "paket"],
  [/\b(tuxim|tuhum|tuxmdan|tuxumdan|tuxumni|tuxumi|tuxmlar|tuxumlar|tuhumdan|yaytso|yaytsa|tuxm|tuxmga)\b/gi, "tuxum"],
  [/\b(bedanadan|bedanani|bedanasi|bedan|bidana|bidanadan|perepel|perepelka)\b/gi, "bedana"],
  [/\b(rolon|rulondan|rulonni|rulonlar|ruloncha|rolondan|rulonli)\b/gi, "rulon"],
  [/\b(salot|solat|salatdan|salatni|salatlar|salatniy|salataga|sallat)\b/gi, "salat"],
  [/\b(panpers|pompers|pampirs|pampersdan|pampersni|pampires|pampir|panpirs)\b/gi, "pampers"],
  [/\b(vlajniy|vlajni|vlajny|vlajnidan|vlajniydan|salfetka|salfetkadan|nam salfetka|valajni|vlajniy salfetka)\b/gi, "vlajni"],
  [/\b(chistoldan|chistolni|chistoli|chistal|chystol)\b/gi, "chistol"],
  [/\b(apryel|opril|apreldan|aprelni|aprelga|april)\b/gi, "aprel"],
  [/\b(mayka|maykadan|maykani|maykalar)\b/gi, "mayka"],
  [/\b(fleyta|flayta|fleytadan|lotok|lotokdan)\b/gi, "lotok"],
  [/\b(skoch|skotch|skochdan)\b/gi, "skoch"],
  [/\b(shampun|shampundan|shampunni)\b/gi, "shampun"],
  [/\b(sovun|sabun|sovin|sovundan)\b/gi, "sovun"],
  [/\b(poroshok|parashok|poroshokdan|paroshokdan|kir yuvish)\b/gi, "poroshok"],
  [/\b(gubka|gupka|gubkadan)\b/gi, "gubka"],
  [/\b(malyar|molyar|falko|folga|falgadan)\b/gi, "folga"],
  [/\b(konteyner|kanteyner|kantinir)\b/gi, "konteyner"],
  [/\b(stakan|stakancha|bir martalik stakan)\b/gi, "stakan"],
  [/\b(tarelka|tarelkacha|likopcha)\b/gi, "tarelka"],
  [/\b(sumka|xalta|xaltadan|kulyok|kulyokdan|kulok)\b/gi, "paket"],
  [/\b(qogoz|kogoz|qogozdan|tualetniy|tualet qogoz|bumaga)\b/gi, "qogoz"],
  [/\b(pachkadan|pachkani|pachkalar|pochka|pochkadan|pashka|upakovka)\b/gi, "pachka"],
  [/\b(karopka|korobka|korobkadan|karobkadan|yashikdan)\b/gi, "karobka"],
  [/\b(mishok|meshok|meshokdan|qopdan)\b/gi, "qop"],

  // To'lov / qarz / nasiya atamalari
  [/\b(qarzka|qarzga|nasiyaka|nasyaga|nasiaga|nasiya|dolg|dolgga|kreditga|keyin beradi|keyinroq|qarzga yoz|qarzga ber|qarzda)\b/gi, "qarzga"],
  [/\b(naqt|naxt|nakd|naxtga|naqtga|naqdda|nalichka|nalichny|nalich|qo'lga naqd|qolga naqd)\b/gi, "naqd"],
  [/\b(klik|kelik|clik|clikga|clickga|kartadan|kartaga|plastikdan|plastikka|paymi|paymega|uzumga|perevod|perivod|o'tkazma|otkazma)\b/gi, "click"],
  [/\b(skidka|skidkadan|chegirmadan|chegirmasi|tushirib ber|arzonlashtir)\b/gi, "chegirma"],
  [/\b(to'lov|tolov|tulov|tölov|oplata|to'ladi|toladi|tulado|bervordi|tashladi|tashlab berdi|uzdi|yopdi|qarzini yopdi|qarz uzdi)\b/gi, "tolov"],
  [/\b(vozvrat|vazvrat|vozrat|qaytarma|qaytardi|qaytarib berdi|obmen|almashtirish|brak|buzilgan|singan|qaytgan)\b/gi, "vozvrat"],

  // Rasxod / xarajat / transport / shaxsiy atamalar
  [/\b(rashod|rasxot|rashot|xarajot|harajot|xarajat|harajat|chiqim|chiqimi|sarflandi)\b/gi, "rasxod"],
  [/\b(zaprafka|zapravka|binzin|benzinka|benzinga|ay 92|ai 92|ay 80|ai 80|ai92|ai80|ay92|yoqilgi|yonilgi|salarka|solyarka|dizel)\b/gi, "benzin"],
  [/\b(metanka|metanga|propanga|propanka|gazga|gaz quyish|gaz quydim|balon gaz)\b/gi, "gaz"],
  [/\b(usta|ustaxona|ustaga|servis|avtoservis|zapchast|zapchastga|tamirlash|ta'mir|tamir|remontga|moy almashtirish|moyga|antifriz|balon yamoq|vulkanizatsiya|yamoq|moyka|mashina yuvish)\b/gi, "remont"],
  [/\b(abed|obed|obet|abet|tushlik|tushlikka|nonushta|kechki ovqat|ovqat|ovqatga|oshga|somsa|somsaga|shashlik|lagman|choy|choyga|kofe|kofega|suvga|yegulik|tamaddi|perekus|choypuli)\b/gi, "abet"],
  [/\b(yolkira|yo'lkira|taksi|taksiga|avtobus|proyezd|marshrutka|dastafka puli|parkovka|stoyanka)\b/gi, "yolkira"],
  [/\b(ozim uchun|o'zim uchun|shaxsiy|shaxsiyga|ozimga|o'zimga|cho'ntak|chontak|uyga|uy uchun|oilaga)\b/gi, "ozim"],
  [/\b(ishxona|ishxonaga|firma uchun|korxona uchun)\b/gi, "ishxona"],

  // Ombor / kirim / narx / eslatma / va'da
  [/\b(kirim qil|kirim qildim|prixod|prihod|olib keldim|tushirdim|omborga qosh|omborga sol|ombor qosh|popolneniye|yuk keldi|yuk tushdi)\b/gi, "kirim"],
  [/\b(bahosi|bahosini|narxini|narxi|senasi|tsenasi|sena|tsena|qiymati)\b/gi, "narx"],
  [/\b(eslatma|eslat|eslatib qoy|ogohlantir|sms yoz|sms yubor|sms tashla|sms jonat|xabar yoz|xabar yubor|xabar tashla|telegram yoz|tg yoz|botdan yoz)\b/gi, "eslatma"],
  [/\b(vada|va'da|vada berdi|soz berdi|vaqt berdi|muddat|oylikda beradi|chisloda beradi)\b/gi, "vada"],

  // Takroriy buyurtma (repeat order)
  [/\b(oxirgidek|oxirgisidek|oxirgi safargidek|kechagidek|kechgidek|odatdagidek|avvalgidek|har doimgidek|doimgidek|eski zakazdek|shunga oxshash|huddi shunday|o'shandek|oshandek|takrorla|povtor)\b/gi, "oxirgidek"],

  // Savol / tahlil / suhbat so'zlari
  [/\b(nechpul|nech pul|nechi pul|nechaga|qancha turadi|hisobla|xisobla|bolib ber|necha som|necha so'm|jami qancha|summasi qancha)\b/gi, "hisobla"],
  [/\b(astatka|ostatka|qoldiq|qoldigi|qancha qoldi|omborda bormi|tugayaptimi|tugab qoldimi|zaxira|zapaz)\b/gi, "astatka"],
  [/\b(marshrut|marshut|dostavka|dastafka|yetkazish|qayerga borish|kimlarga kirish|bekat|yol xaritasi|navbat|tartib)\b/gi, "marshrut"],
  [/\b(tahlil|analiz|xulosa|xisobot|hisobot|maslahat|maslaxat|tavsiya|ahvol|vaziyat|biznes qalay|savdo qalay|qanday ketyapti|nima qilishim kerak|bugun nima|qisqacha)\b/gi, "xulosa"],
  [/\b(foyda|daromad|pribil|marja|sof foyda|qancha qoldi foyda|eng foydali|kop sotilgan|lider|top tovar|xit)\b/gi, "foyda"],
  [/\b(assalom|assalomu alaykum|salom|salomaleykum|privet|salam|qalesiz|qaleysan|yaxshimisiz|ishlar qalay|nima gap|zor misiz)\b/gi, "salom"],
  [/\b(raxmat|rahmat|tashakkur|katta rahmat|baraka toping|spasibo|malades|molodes|gap yoq|ajoyib|zo'rsan|zorsan)\b/gi, "rahmat"],
  [/\b(sen kimsan|kim san|nima qila olasan|imkoniyatlaring|qanday ishlaysan|nima bilasan|yordam|pomosh|help|o'zingni tanishtir)\b/gi, "yordam"],
  [/\b(sovib|yoqolgan|kelmay qoygan|tashlab ketgan|otmay|sotilmay|turib qolgan|uzoq vaqt|uncha olmaydigan)\b/gi, "sovib"],
  [/\b(kassa|seif|seyf|pul qancha|naqd qancha|topshiradigan|topshiriladigan|tushum|aylanma|oborot|viruchka)\b/gi, "kassa"],
  [/\b(qarzlar|qarzdor|qarzdorlar|kim qarzdor|qancha qarzi|doljnik|berishi kerak|qarz royxati)\b/gi, "qarzdor"],
  [/\b(sotuvlar|bugungi savdo|kechagi savdo|haftalik|oylik|taqqos|solishtir|dinamika|osish|pasayish)\b/gi, "savdo"],
  [/\b(katalog|mahsulotlar|tovarlar|nimalar bor|qanaqa tovar|qanaqa mahsulot|narxnom|narxlar|prays|price)\b/gi, "katalog"],
  [/\b(xodim|ishchi|sotuvchi|dastafchik|kuryer|agentlar|kim kop sotdi|reyting|musobaqa)\b/gi, "xodim"],
  [/\b(prognoz|ertaga|ertangi yuk|qancha olish|nima olish|buyurtma rejasi|ertaga kerak)\b/gi, "ertaga"],
  [/\b(telegram|tg|bot|zakazlar|buyurtmalar|kelgan zakaz|onlayn zakaz|tushgan zakaz)\b/gi, "telegram"],
  [/\b(agentmi|ai yaxshimi|suniy intellekt yaxshimi|yoki agent|farqi nima|agentlar nima)\b/gi, "ai_vs_agent"],
  [/\b(bilmayman|tushunmadim|ob-havo|ob havo|hazil|latifa|anekdot|she'r|yangi yil)\b/gi, "suhbat"],
];

/**
 * Kengaytirilgan o'zbekcha qo'shimcha kesuvchi (agglutinative stemmer)
 */
export function stemUzbekTradeWord(word: string): string {
  const w = word.toLowerCase().trim();
  if (w.length <= 3) return w;
  const stripped = w.replace(
    /(lardagini|larimizdan|larimizni|larimizga|larimiz|laridan|lariga|larini|larida|lardan|larni|larga|larda|dagilar|dagi|ning|dan|tan|lar|miz|ing|gan|yap|moq|dim|dik|sin|chi|cha|ga|ka|qa|ni|da|ta|si)$/i,
    ""
  );
  return stripped.length >= 3 ? stripped : w;
}

/**
 * Matnni (Kirill/Lotin/Sheva/STT) savdo lug'ati yordamida normallashtiradi.
 * Kasr sonlar (2.5 / 2,5) va ko'p qatorli matn (\n, :, ,, ;) buzilmaydi!
 */
export function applyUzbekLexiconRepair(raw: string): string {
  let out = toLatin(raw || "")
    .toLowerCase()
    .replace(/[‘’`ʻʼ']/g, "")
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/(?<!\d)\.(?!\d)|[!?]+/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();

  // Raqam + "kilolik / kirali / kgli / kglik / talik"
  out = out
    .replace(/\b(\d+)\s*(?:kirali|kiralik|kiralidan|kiloli|kilolik|kilolidan|kilalig|kilalik|kilalidan|kilogramli|kilogramlik|kglik|kgli|kg\s*lik|kg\s*li|kilo\s*lik|kilo\s*li|kilogramm)\b/gi, "$1kg")
    .replace(/\b(\d+)\s*(?:ka|k)\s+(?=(?:paket|pakit|poket|salat|rulon|tuxum|tuxim|bedana|aprel|pampers|vlajni|chistol|qop|mayka))/gi, "$1kg ")
    .replace(/\b(\d+)\s*talidan\b/gi, "$1talik")
    .replace(/\b(\d+)\s+talik\b/gi, "$1talik")
    .replace(/\b(?:d|de|da|di)[-\s]*(?:1|bir|birinchi)\b/gi, "d1")
    .replace(/\b(?:d|de|da|di)[-\s]*(?:2|ikki|ikkinchi)\b/gi, "d2")
    .replace(/\b(?:d|de|da|di)[-\s]*(?:3|uch|uchinchi)\b/gi, "d3")
    .replace(/\bpoltora\b/gi, "1.5")
    .replace(/\bpol\s+kilo\b/gi, "0.5 kg")
    .replace(/\byarim\s+kilo\b/gi, "0.5 kg")
    .replace(/\bchorak\s+kilo\b/gi, "0.25 kg")
    .replace(/\b(?:nimta|yarimta)\b/gi, "0.5");

  for (const [pattern, replacement] of STT_WORD_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }

  return out.replace(/[ \t]+/g, " ").trim();
}

/**
 * Lug'at hajmi statistikasi (UI da halol raqam ko'rsatish uchun)
 */
export function getUzbekLexiconStats(): {
  numberWords: number;
  unitSynonyms: number;
  sttPatternGroups: number;
  totalVocabularyTerms: number;
} {
  const numberWords = Object.keys(UZBEK_EXTENDED_WORD_NUMBERS).length;
  const unitSynonyms = Object.keys(UNIT_SYNONYM_MAP).length;
  const sttPatternGroups = STT_WORD_REPLACEMENTS.length;
  let totalTerms = numberWords + unitSynonyms;
  for (const [rx] of STT_WORD_REPLACEMENTS) {
    const inside = rx.source.replace(/\\b|\(|\)/g, "");
    totalTerms += inside.split("|").filter(Boolean).length;
  }
  return {
    numberWords,
    unitSynonyms,
    sttPatternGroups,
    totalVocabularyTerms: totalTerms,
  };
}
