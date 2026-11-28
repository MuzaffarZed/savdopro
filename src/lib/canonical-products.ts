import { createLocalProduct, listLocalProducts, reorderLocalProducts, type LocalProduct } from "./local-db";

export interface CanonicalProductSpec {
  name: string;
  category: string;
  unit: string;
  aliases: string[];
}

export const CANONICAL_35_PRODUCTS: CanonicalProductSpec[] = [
  { name: "Tuxum D1", category: "Tuxum", unit: "dona", aliases: ["tuxumd1", "d1"] },
  { name: "Tuxum D2", category: "Tuxum", unit: "dona", aliases: ["tuxumd2", "d2"] },
  { name: "Tuxum D3", category: "Tuxum", unit: "dona", aliases: ["tuxumd3", "d3"] },
  { name: "Tuxum bedana", category: "Tuxum", unit: "dona", aliases: ["bedana", "tuxumbedana"] },
  { name: "Paket 1 kg", category: "Paketlar", unit: "kg", aliases: ["1kg", "paket1kg"] },
  { name: "Paket 3 kg", category: "Paketlar", unit: "kg", aliases: ["3kg", "paket3kg"] },
  { name: "Paket 5 kg", category: "Paketlar", unit: "kg", aliases: ["5kg", "paket5kg"] },
  { name: "Paket 10 kg", category: "Paketlar", unit: "kg", aliases: ["10kg", "paket10kg"] },
  { name: "Paket 25 kg", category: "Paketlar", unit: "kg", aliases: ["25kg", "paket25kg"] },
  { name: "Paket Rulon", category: "Paketlar", unit: "dona", aliases: ["rulon", "paketrulon"] },
  { name: "Paket Salat", category: "Paketlar", unit: "dona", aliases: ["salat", "paketsalat"] },
  { name: "Paket Musir", category: "Paketlar", unit: "dona", aliases: ["musir", "musor", "paketmusir"] },
  { name: "Aprel 250", category: "Aprel", unit: "dona", aliases: ["aprel250", "aprel250gr"] },
  { name: "Aprel 900", category: "Aprel", unit: "dona", aliases: ["aprel900", "aprel900gr"] },
  { name: "Aprel 1800", category: "Aprel", unit: "dona", aliases: ["aprel1800", "aprel1800gr"] },
  { name: "Avtomat 900", category: "Avtomat", unit: "dona", aliases: ["avtomat900", "avtomat900gr"] },
  { name: "Avtomat 1.5", category: "Avtomat", unit: "dona", aliases: ["avtomat15", "avtomat15kg"] },
  { name: "Avtomat 3", category: "Avtomat", unit: "dona", aliases: ["avtomat3", "avtomat3kg"] },
  { name: "Gel Katta", category: "Gel", unit: "dona", aliases: ["gelkatta"] },
  { name: "Gel Kichik", category: "Gel", unit: "dona", aliases: ["gelkichik"] },
  { name: "Chistol", category: "Tozalash", unit: "dona", aliases: ["chistol"] },
  { name: "J. Milo", category: "Tozalash", unit: "dona", aliases: ["jmilo", "milo"] },
  { name: "Pampers", category: "Gigiyena", unit: "dona", aliases: ["pampers"] },
  { name: "Nihol", category: "Boshqa", unit: "dona", aliases: ["nihol"] },
  { name: "Suyuq poroshok 1.5", category: "Suyuq", unit: "dona", aliases: ["suyuqporoshok15", "suyuqparashok15"] },
  { name: "Suyuq poroshok 2.2", category: "Suyuq", unit: "dona", aliases: ["suyuqporoshok22", "suyuqparashok22"] },
  { name: "Suyuq marta 2.4", category: "Suyuq", unit: "dona", aliases: ["suyuqmarta24", "martasuyuq24"] },
  { name: "Sezam 100", category: "Sezam", unit: "dona", aliases: ["sezam100"] },
  { name: "Sezam 140", category: "Sezam", unit: "dona", aliases: ["sezam140"] },
  { name: "Sezam 180", category: "Sezam", unit: "dona", aliases: ["sezam180"] },
  { name: "Sezam 2 kg", category: "Sezam", unit: "kg", aliases: ["sezam2kg", "sezam2"] },
  { name: "Sezam qurt dona", category: "Sezam", unit: "dona", aliases: ["sezamqurtdona", "qurtdona"] },
  { name: "Sezam qurt 6 talik", category: "Sezam", unit: "dona", aliases: ["sezamqurt6talik", "qurt6talik"] },
  { name: "Sezam qurt Kg", category: "Sezam", unit: "kg", aliases: ["sezamqurtkg", "qurtkg"] },
  { name: "Marta gel 2.4 g", category: "Gel", unit: "dona", aliases: ["martagel24g", "martagel24", "gel24kgmarta"] },
];

export function normalizeProductKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function findCanonicalSlot(productName: string): number {
  const key = normalizeProductKey(productName);
  if (!key) return -1;
  const exactIdx = CANONICAL_35_PRODUCTS.findIndex((s) => normalizeProductKey(s.name) === key);
  if (exactIdx >= 0) return exactIdx;
  return CANONICAL_35_PRODUCTS.findIndex((s) =>
    s.aliases.some((al) => al === key || (al.length >= 4 && key === al))
  );
}

/**
 * Mavjud mahsulotlarni yo'qotmasdan/o'zgartirmasdan ularning tartibini 35 talik shablon bo'yicha tekislash.
 * Ro'yxatda yo'q qo'shimcha tovarlar oxirida o'z tartibida qoladi.
 */
export function sortDraftByCanonical35(list: LocalProduct[]): LocalProduct[] {
  const withIdx = list.map((p, origIdx) => ({
    p,
    slot: findCanonicalSlot(p.name),
    origIdx,
  }));
  return withIdx
    .sort((a, b) => {
      const aHas = a.slot >= 0;
      const bHas = b.slot >= 0;
      if (aHas && bHas && a.slot !== b.slot) return a.slot - b.slot;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.origIdx - b.origIdx;
    })
    .map((x) => x.p);
}

/**
 * 35 talik ro'yxatdan bazada hali kiritilmaganlarini 0 narx bilan xavfsiz qo'shadi (mavjudlariga tegmaydi)
 * va barchasini 1..35 ketma-ketlikda qotiradi.
 */
export async function addMissingCanonical35Products(): Promise<{ added: number; total: number }> {
  const existing = await listLocalProducts();
  const matchedSlots = new Set<number>();
  for (const p of existing) {
    const slot = findCanonicalSlot(p.name);
    if (slot >= 0) matchedSlots.add(slot);
  }

  let added = 0;
  for (let i = 0; i < CANONICAL_35_PRODUCTS.length; i++) {
    if (matchedSlots.has(i)) continue;
    const spec = CANONICAL_35_PRODUCTS[i];
    await createLocalProduct({
      name: spec.name,
      category: spec.category,
      unit: spec.unit,
      sell_price: 0,
      cost_price: 0,
      pinned: true,
      in_chart: true,
      sort_order: i + 1,
    });
    added += 1;
  }

  const allNow = await listLocalProducts();
  const ordered = sortDraftByCanonical35(allNow);
  await reorderLocalProducts(ordered.map((p) => p.id));
  return { added, total: ordered.length };
}
