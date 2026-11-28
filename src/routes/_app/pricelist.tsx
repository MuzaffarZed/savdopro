import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/PageHeader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download, Tag, Search, Printer, Pencil, Check, X, RotateCcw, Save, SlidersHorizontal } from "lucide-react";
import { fmtMoney, fmtNum } from "@/lib/format";
import { downloadCSV } from "@/lib/csv";
import { StatCard } from "@/components/layout/StatCard";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { usePricelist, setDefaultMarkup, upsertOverride, deleteOverride, deleteAllOverrides } from "@/lib/use-pricelist";
import { batchUpdateLocalPrices, listLocalProducts } from "@/lib/local-db";
import { smartSearchMatch } from "@/lib/search-utils";

export const Route = createFileRoute("/_app/pricelist")({ component: PricelistPage });

function PricelistPage() {
  const qc = useQueryClient();
  const { defaultMarkup: markup, overrides } = usePricelist();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editMarkup, setEditMarkup] = useState<string>("");
  const [editPrice, setEditPrice] = useState<string>("");
  const [batchMode, setBatchMode] = useState(false);
  const [batchSell, setBatchSell] = useState<Record<string, string>>({});
  const [batchCost, setBatchCost] = useState<Record<string, string>>({});
  const [batchStock, setBatchStock] = useState<Record<string, string>>({});
  const [batchSaving, setBatchSaving] = useState(false);

  const setMarkupSafe = async (n: number) => {
    try {
      await setDefaultMarkup(n);
      void qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const { data: products } = useQuery({
    queryKey: ["local-products"],
    queryFn: listLocalProducts,
  });

  const rows = useMemo(() => {
    return (products ?? []).map((p) => {
      const avgCost = p.cost_price;
      const ov = overrides[p.id];
      const effMarkup = ov?.markup ?? markup;
      let sell: number;
      let isCustom = false;
      if (ov?.price !== undefined) {
        sell = Math.round(ov.price);
        isCustom = true;
      } else if (ov?.markup !== undefined) {
        sell = Math.round(avgCost * (1 + effMarkup / 100));
        isCustom = true;
      } else if (p.sell_price > 0) {
        sell = Math.round(p.sell_price);
      } else {
        sell = Math.round(avgCost * (1 + markup / 100));
      }
      const realMarkup = avgCost > 0 ? Math.round(((sell - avgCost) / avgCost) * 100) : 0;
      return {
        product_id: p.id,
        name: p.name,
        category: p.category,
        qty: p.stock_qty,
        sold_qty: p.sold_qty,
        avgCost,
        sell,
        profitPerUnit: sell - avgCost,
        isCustom,
        effMarkup: realMarkup,
      };
    });
  }, [products, markup, overrides]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    rows.forEach((r) => r.category && s.add(r.category));
    return Array.from(s).sort();
  }, [rows]);

  const filtered = rows.filter(
    (r) => (category === "all" || r.category === category) && (!search.trim() || smartSearchMatch(r.name, search))
  );

  const exportCsv = () => {
    downloadCSV(
      `narxnoma.csv`,
      filtered.map((r) => ({
        mahsulot: r.name,
        kategoriya: r.category ?? "",
        sotilgan_soni: r.sold_qty,
        tannarx: Math.round(r.avgCost),
        umumiy_sotuv_narxi: r.sell,
        ustama_foiz: r.effMarkup,
      }))
    );
  };

  const startEdit = (r: { product_id: string; sell: number; effMarkup: number }) => {
    setEditingId(r.product_id);
    setEditMarkup(String(r.effMarkup));
    setEditPrice(String(r.sell));
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditMarkup("");
    setEditPrice("");
  };

  const saveEdit = async (productId: string, avgCost: number, mode: "markup" | "price") => {
    if (mode === "markup") {
      const m = Number(editMarkup);
      if (!Number.isFinite(m)) {
        toast.error("Foiz noto'g'ri");
        return;
      }
      await upsertOverride(productId, { markup: m });
      toast.success(`Ustama saqlandi: ${m}%`);
    } else {
      const p = Number(editPrice);
      if (!Number.isFinite(p) || p < 0) {
        toast.error("Narx 0 dan kichik bo'lmasligi kerak");
        return;
      }
      await upsertOverride(productId, { price: p });
      const m = avgCost > 0 ? Math.round(((p - avgCost) / avgCost) * 100) : 0;
      toast.success(`Umumiy narx saqlandi: ${fmtMoney(p)} (${m}%)`);
    }
    void qc.invalidateQueries();
    cancelEdit();
  };

  const resetOne = async (productId: string) => {
    await deleteOverride(productId);
    cancelEdit();
    void qc.invalidateQueries();
    toast.success("Standart holatga qaytarildi");
  };

  const resetAll = async () => {
    if (Object.keys(overrides).length === 0) return;
    if (!confirm("Barcha individual narxlarni tiklashga ishonchingiz komilmi?")) return;
    await deleteAllOverrides();
    void qc.invalidateQueries();
    toast.success("Barcha o'zgartirishlar tiklandi");
  };

  const enterBatchMode = () => {
    const nextSell: Record<string, string> = {};
    const nextCost: Record<string, string> = {};
    const nextStock: Record<string, string> = {};
    rows.forEach((r) => {
      nextSell[r.product_id] = String(r.sell);
      nextCost[r.product_id] = String(Math.round(r.avgCost));
      nextStock[r.product_id] = String(r.qty);
    });
    setBatchSell(nextSell);
    setBatchCost(nextCost);
    setBatchStock(nextStock);
    setEditingId(null);
    setBatchMode(true);
  };

  const batchChanges = useMemo(() => {
    const out: Array<{ id: string; sell_price: number; cost_price: number; stock_qty: number }> = [];
    if (!batchMode) return out;
    for (const r of rows) {
      const s = Number(batchSell[r.product_id] ?? r.sell);
      const c = Number(batchCost[r.product_id] ?? r.avgCost);
      const st = Number(batchStock[r.product_id] ?? r.qty);
      const safeS = Number.isFinite(s) && s >= 0 ? Math.round(s) : r.sell;
      const safeC = Number.isFinite(c) && c >= 0 ? Math.round(c) : Math.round(r.avgCost);
      const safeSt = Number.isFinite(st) && st >= 0 ? Math.round(st * 1000) / 1000 : r.qty;
      if (safeS !== r.sell || safeC !== Math.round(r.avgCost) || safeSt !== r.qty) {
        out.push({ id: r.product_id, sell_price: safeS, cost_price: safeC, stock_qty: safeSt });
      }
    }
    return out;
  }, [batchMode, rows, batchSell, batchCost, batchStock]);

  const saveBatchPrices = async () => {
    if (batchChanges.length === 0) {
      setBatchMode(false);
      return;
    }
    setBatchSaving(true);
    try {
      const count = await batchUpdateLocalPrices(batchChanges);
      await qc.invalidateQueries();
      setBatchMode(false);
      toast.success(`${count} ta mahsulot narxi bittada yangilandi!`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBatchSaving(false);
    }
  };

  const customCount = Object.keys(overrides).length;

  return (
    <>
      <PageHeader
        title="Narxnoma — Umumiy Narxlar"
        description="Har bir mahsulotga xohlagan umumiy narxni internetsiz belgilang"
        action={
          <div className="flex items-center gap-2 flex-wrap">
            {batchMode ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setBatchMode(false)}>
                  Bekor
                </Button>
                <Button size="sm" onClick={() => void saveBatchPrices()} disabled={batchSaving} className="gap-1.5 font-semibold">
                  <Save className="h-3.5 w-3.5" />
                  {batchSaving ? "Saqlanmoqda..." : `Barchasini saqlash (${batchChanges.length})`}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="default" onClick={enterBatchMode} className="gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Tez narx kiritish
              </Button>
            )}
            {customCount > 0 && !batchMode && (
              <Button size="sm" variant="outline" onClick={resetAll}>
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> {customCount} tiklash
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => window.print()} className="hidden sm:inline-flex">
              <Printer className="h-3.5 w-3.5 mr-1" /> Chop
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="h-3.5 w-3.5 mr-1" /> CSV
            </Button>
          </div>
        }
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-6 space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <StatCard label="Jami mahsulotlar" value={String(filtered.length)} icon={<Tag className="h-4 w-4" />} />
          <StatCard label="Umumiy narx belgilangan" value={String(customCount)} icon={<Tag className="h-4 w-4" />} accent="success" />
          <StatCard label="Standart ustama" value={`${markup}%`} icon={<Tag className="h-4 w-4" />} />
        </div>

        <div className="rounded-lg border bg-card p-3 lg:p-4 grid gap-3 grid-cols-1 sm:grid-cols-[1fr_180px_140px]">
          <div className="space-y-1.5">
            <Label className="text-xs">Qidiruv</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Mahsulot nomi..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Kategoriya</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Barchasi</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Standart ustama, %</Label>
            <Input type="number" min={0} max={500} value={markup} onChange={(e) => void setMarkupSafe(Number(e.target.value) || 0)} />
          </div>
        </div>

        <div className="rounded-lg border bg-card overflow-hidden">
          {batchMode && (
            <div className="flex items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-3 py-2 text-xs">
              <span className="font-medium text-primary">
                Tez narx kiritish rejimi — barcha qatorlarni yozib, &quot;Barchasini saqlash&quot; ni bosing.
              </span>
              <span className="font-mono font-bold shrink-0">{batchChanges.length} ta o'zgardi</span>
            </div>
          )}
          <div className="sm:hidden divide-y">
            {filtered.map((r, idx) => {
              const isEditing = editingId === r.product_id;
              return (
                <div key={r.product_id} className={cn("px-3 py-2.5", isEditing && "bg-primary/5")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm truncate flex items-center gap-1.5">
                        <span className="font-mono text-[11px] text-muted-foreground">#{idx + 1}</span>
                        <span className="truncate">{r.name}</span>
                        {r.isCustom && (
                          <span className="text-[9px] uppercase tracking-wider px-1 py-0.5 rounded bg-warning/15 text-warning font-semibold shrink-0">
                            Erkin narx
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        {r.category ?? "—"} · sotilgan: <span className="font-mono">{fmtNum(r.sold_qty)}</span>
                      </div>
                      {!batchMode && (
                        <div className="text-[11px] text-muted-foreground font-mono mt-0.5">
                          Sotuv narxi: <span className="font-semibold text-primary">{fmtMoney(r.sell)}</span>
                        </div>
                      )}
                    </div>
                    {!batchMode && (
                      <div className="flex items-center gap-1 shrink-0">
                        {isEditing ? (
                          <>
                            <Button size="icon" variant="default" className="h-8 w-8" onClick={() => void saveEdit(r.product_id, r.avgCost, "price")}>
                              <Check className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={cancelEdit}>
                              <X className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => startEdit(r)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            {r.isCustom && (
                              <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" onClick={() => void resetOne(r.product_id)}>
                                <RotateCcw className="h-4 w-4" />
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  {batchMode && (
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      <div>
                        <Label className="text-[10px]">Sotuv narxi</Label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={batchSell[r.product_id] ?? String(r.sell)}
                          onChange={(e) => setBatchSell((p) => ({ ...p, [r.product_id]: e.target.value }))}
                          className="h-9 font-mono font-bold text-primary"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px]">Tannarx</Label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={batchCost[r.product_id] ?? String(Math.round(r.avgCost))}
                          onChange={(e) => setBatchCost((p) => ({ ...p, [r.product_id]: e.target.value }))}
                          className="h-9 font-mono"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px]">Astatka</Label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={batchStock[r.product_id] ?? String(r.qty)}
                          onChange={(e) => setBatchStock((p) => ({ ...p, [r.product_id]: e.target.value }))}
                          className="h-9 font-mono text-sky-400"
                        />
                      </div>
                    </div>
                  )}
                  {isEditing && !batchMode && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-[10px]">Narx (so'm)</Label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={editPrice}
                          onChange={(e) => {
                            setEditPrice(e.target.value);
                            const p = Number(e.target.value);
                            if (Number.isFinite(p) && r.avgCost > 0) setEditMarkup(String(Math.round(((p - r.avgCost) / r.avgCost) * 100)));
                          }}
                          className="h-9 font-mono"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px]">Ustama %</Label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={editMarkup}
                          onChange={(e) => {
                            setEditMarkup(e.target.value);
                            const m = Number(e.target.value);
                            if (Number.isFinite(m)) setEditPrice(String(Math.round(r.avgCost * (1 + m / 100))));
                          }}
                          className="h-9 font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {filtered.length === 0 && <div className="px-4 py-12 text-center text-sm text-muted-foreground">Mahsulot topilmadi</div>}
          </div>

          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 text-left">Mahsulot</th>
                  <th className="px-4 py-2 text-left">Kategoriya</th>
                  <th className="px-4 py-2 text-right">Astatka</th>
                  <th className="px-4 py-2 text-right">Sotilgan</th>
                  <th className="px-4 py-2 text-right">Tannarx</th>
                  <th className="px-4 py-2 text-right">Ustama %</th>
                  <th className="px-4 py-2 text-right">Umumiy sotuv narxi</th>
                  <th className="px-4 py-2 w-[1%]" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const isEditing = editingId === r.product_id;
                  return (
                    <tr key={r.product_id} className={cn("border-b last:border-0 hover:bg-muted/20", isEditing && "bg-primary/5")}>
                      <td className="px-4 py-2 font-medium">{r.name}</td>
                      <td className="px-4 py-2 text-muted-foreground">{r.category ?? "—"}</td>
                      <td className="px-4 py-2 text-right font-mono">
                        {batchMode ? (
                          <Input
                            type="number"
                            inputMode="decimal"
                            value={batchStock[r.product_id] ?? String(r.qty)}
                            onChange={(e) => setBatchStock((p) => ({ ...p, [r.product_id]: e.target.value }))}
                            className="h-8 w-24 ml-auto font-mono text-right text-sky-400"
                          />
                        ) : (
                          fmtNum(r.qty)
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono">{fmtNum(r.sold_qty)}</td>
                      <td className="px-4 py-2 text-right font-mono text-muted-foreground">
                        {batchMode ? (
                          <Input
                            type="number"
                            inputMode="decimal"
                            value={batchCost[r.product_id] ?? String(Math.round(r.avgCost))}
                            onChange={(e) => setBatchCost((p) => ({ ...p, [r.product_id]: e.target.value }))}
                            className="h-8 w-28 ml-auto font-mono text-right"
                          />
                        ) : (
                          fmtMoney(r.avgCost)
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono">
                        {isEditing && !batchMode ? (
                          <Input
                            type="number"
                            value={editMarkup}
                            onChange={(e) => {
                              setEditMarkup(e.target.value);
                              const m = Number(e.target.value);
                              if (Number.isFinite(m)) setEditPrice(String(Math.round(r.avgCost * (1 + m / 100))));
                            }}
                            className="h-8 w-24 ml-auto font-mono text-right"
                          />
                        ) : (
                          `${r.effMarkup}%`
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-primary">
                        {batchMode ? (
                          <Input
                            type="number"
                            inputMode="decimal"
                            value={batchSell[r.product_id] ?? String(r.sell)}
                            onChange={(e) => setBatchSell((p) => ({ ...p, [r.product_id]: e.target.value }))}
                            className="h-8 w-32 ml-auto font-mono font-bold text-right"
                          />
                        ) : isEditing ? (
                          <Input
                            type="number"
                            value={editPrice}
                            onChange={(e) => {
                              setEditPrice(e.target.value);
                              const p = Number(e.target.value);
                              if (Number.isFinite(p) && r.avgCost > 0) setEditMarkup(String(Math.round(((p - r.avgCost) / r.avgCost) * 100)));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEdit(r.product_id, r.avgCost, "price");
                              if (e.key === "Escape") cancelEdit();
                            }}
                            className="h-8 w-28 ml-auto font-mono text-right"
                          />
                        ) : (
                          fmtMoney(r.sell)
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {batchMode ? null : isEditing ? (
                          <div className="inline-flex gap-1">
                            <Button size="icon" variant="default" className="h-7 w-7" onClick={() => void saveEdit(r.product_id, r.avgCost, "price")}>
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={cancelEdit}>
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => startEdit(r)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-sm text-muted-foreground">Mahsulot topilmadi</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
