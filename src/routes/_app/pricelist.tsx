import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/PageHeader";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Tag, Search, Printer, Pencil, Check, X, RotateCcw, Save, SlidersHorizontal, Users } from "lucide-react";
import { fmtMoney, fmtNum, getProductUnit } from "@/lib/format";
import { downloadCSV } from "@/lib/csv";
import { StatCard } from "@/components/layout/StatCard";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { usePricelist, setDefaultMarkup, upsertOverride, deleteOverride, deleteAllOverrides } from "@/lib/use-pricelist";
import {
  batchUpdateLocalPrices,
  deleteCustomerCustomPrice,
  listCustomerCustomPrices,
  listLocalCustomers,
  listLocalProducts,
  setCustomerCustomPrice,
} from "@/lib/local-db";
import { pushLocalChangesToNetwork } from "@/lib/network-sync";
import { rankCustomersSmart, smartSearchMatch } from "@/lib/search-utils";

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

  // VIP / Customer & Kg pricing tab
  const [vipCustomerQuery, setVipCustomerQuery] = useState("");
  const [vipCustomerId, setVipCustomerId] = useState("");
  const [vipDraft, setVipDraft] = useState<Record<string, string>>({});
  const [vipKgDraft, setVipKgDraft] = useState<Record<string, string>>({});

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const { data: customerPrices = [], refetch: refetchVip } = useQuery({
    queryKey: ["vip-customer-prices", vipCustomerId],
    queryFn: () => listCustomerCustomPrices(vipCustomerId || undefined),
    enabled: Boolean(vipCustomerId),
  });

  const vipRankedCustomers = useMemo(() => {
    const q = vipCustomerQuery.trim();
    return (q ? rankCustomersSmart(customers, q).map((r) => r.item) : customers).slice(0, 60);
  }, [customers, vipCustomerQuery]);

  const vipSelectedCustomer = useMemo(
    () => customers.find((c) => c.id === vipCustomerId) ?? null,
    [customers, vipCustomerId]
  );

  const vipPriceMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of customerPrices) {
      if (r.customer_id !== vipCustomerId) continue;
      if (r.unit) m.set(`${r.product_id}::${r.unit}`, r.sell_price);
      else m.set(r.product_id, r.sell_price);
    }
    return m;
  }, [customerPrices, vipCustomerId]);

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
    void pushLocalChangesToNetwork({ silent: true });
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
      void pushLocalChangesToNetwork({ silent: true });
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
        <Tabs defaultValue="general" className="space-y-4">
          <TabsList className="grid w-full max-w-md grid-cols-2">
            <TabsTrigger value="general" className="text-xs gap-1.5">
              <Tag className="h-3.5 w-3.5" /> Umumiy narxnoma
            </TabsTrigger>
            <TabsTrigger value="vip" className="text-xs gap-1.5">
              <Users className="h-3.5 w-3.5" /> VIP Mijoz &amp; Kg narxlar
            </TabsTrigger>
          </TabsList>

          <TabsContent value="vip" className="space-y-3">
            <div className="rounded-lg border bg-card p-3 sm:p-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">1. Mijozni tanlang (Aqlli qidiruv)</Label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      className="pl-8 h-9 text-xs"
                      placeholder="Ism, manzil, telefon..."
                      value={vipCustomerQuery}
                      onChange={(e) => setVipCustomerQuery(e.target.value)}
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded-md border divide-y bg-background">
                    {vipRankedCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setVipCustomerId(c.id);
                          setVipDraft({});
                          setVipKgDraft({});
                        }}
                        className={cn(
                          "w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between hover:bg-muted/40",
                          vipCustomerId === c.id && "bg-primary/12 text-primary font-semibold"
                        )}
                      >
                        <span className="truncate">{c.name}</span>
                        {c.phone && <span className="text-[10px] font-mono text-muted-foreground shrink-0 ml-2">{c.phone}</span>}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg border border-dashed bg-muted/20 p-3 flex flex-col justify-center space-y-1 text-xs">
                  <div className="font-semibold text-foreground">
                    {vipSelectedCustomer ? `Tanlangan mijoz: ${vipSelectedCustomer.name}` : "Mijoz tanlanmagan"}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Bu yerda har bir do&apos;kon uchun alohida asosiy birlik (dona/pachka) hamda <b>kg narxi</b>ni
                    belgilashingiz mumkin. Kassada bu mijozni tanlasangiz, narxlar avtomatik qo&apos;llanadi.
                  </p>
                </div>
              </div>

              {vipSelectedCustomer && (
                <div className="rounded-lg border overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-muted-foreground border-b">
                      <tr>
                        <th className="px-3 py-2 text-left">Mahsulot</th>
                        <th className="px-3 py-2 text-right">Asosiy narx</th>
                        <th className="px-3 py-2 text-right">Mijoz narxi (asosiy)</th>
                        <th className="px-3 py-2 text-right">Mijoz Kg narxi</th>
                        <th className="px-3 py-2 text-right">Amal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filtered.map((r) => {
                        const prod = (products ?? []).find((x) => x.id === r.product_id);
                        const baseU = getProductUnit(r.name, r.category, prod?.unit);
                        const curVipBase = vipPriceMap.get(`${r.product_id}::${baseU}`) ?? vipPriceMap.get(r.product_id);
                        const curVipKg = vipPriceMap.get(`${r.product_id}::kg`);
                        const baseVal = vipDraft[r.product_id] ?? (curVipBase !== undefined ? String(curVipBase) : "");
                        const kgVal = vipKgDraft[r.product_id] ?? (curVipKg !== undefined ? String(curVipKg) : "");
                        return (
                          <tr key={r.product_id} className="hover:bg-muted/20">
                            <td className="px-3 py-2 font-medium">
                              <div>{r.name}</div>
                              <div className="text-[10px] text-muted-foreground">Birlik: {baseU}</div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                              {fmtMoney(r.sell)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <MoneyInput
                                placeholder={String(r.sell)}
                                value={baseVal}
                                onValueChange={(v) => setVipDraft((p) => ({ ...p, [r.product_id]: v }))}
                                className="h-8 w-28 ml-auto text-right font-mono text-xs"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <MoneyInput
                                placeholder={prod?.kg_sell_price ? String(prod.kg_sell_price) : "Kg narxi"}
                                value={kgVal}
                                onValueChange={(v) => setVipKgDraft((p) => ({ ...p, [r.product_id]: v }))}
                                className="h-8 w-28 ml-auto text-right font-mono text-xs"
                              />
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  onClick={async () => {
                                    const bNum = Number(baseVal);
                                    const kNum = Number(kgVal);
                                    if (baseVal.trim() && Number.isFinite(bNum) && bNum >= 0) {
                                      await setCustomerCustomPrice(vipSelectedCustomer.id, r.product_id, bNum, baseU);
                                    }
                                    if (kgVal.trim() && Number.isFinite(kNum) && kNum >= 0) {
                                      await setCustomerCustomPrice(vipSelectedCustomer.id, r.product_id, kNum, "kg");
                                    }
                                    await refetchVip();
                                    await qc.invalidateQueries({ queryKey: ["customer-last-prices"] });
                                    toast.success(`${vipSelectedCustomer.name}: "${r.name}" VIP narxi saqlandi`);
                                  }}
                                >
                                  <Save className="h-3 w-3 mr-1" /> Saqlash
                                </Button>
                                {(curVipBase !== undefined || curVipKg !== undefined) && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-rose-500"
                                    title="VIP narxni tozalash"
                                    onClick={async () => {
                                      await deleteCustomerCustomPrice(vipSelectedCustomer.id, r.product_id, baseU);
                                      await deleteCustomerCustomPrice(vipSelectedCustomer.id, r.product_id, "kg");
                                      setVipDraft((p) => {
                                        const n = { ...p };
                                        delete n[r.product_id];
                                        return n;
                                      });
                                      setVipKgDraft((p) => {
                                        const n = { ...p };
                                        delete n[r.product_id];
                                        return n;
                                      });
                                      await refetchVip();
                                      await qc.invalidateQueries({ queryKey: ["customer-last-prices"] });
                                      toast.info("VIP narx o'chirildi");
                                    }}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="general" className="space-y-4">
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
                        <MoneyInput
                          value={batchSell[r.product_id] ?? String(r.sell)}
                          onValueChange={(v) => setBatchSell((p) => ({ ...p, [r.product_id]: v }))}
                          className="h-9 font-bold text-primary"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px]">Tannarx</Label>
                        <MoneyInput
                          value={batchCost[r.product_id] ?? String(Math.round(r.avgCost))}
                          onValueChange={(v) => setBatchCost((p) => ({ ...p, [r.product_id]: v }))}
                          className="h-9"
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
                        <MoneyInput
                          value={editPrice}
                          onValueChange={(v) => {
                            setEditPrice(v);
                            const p = Number(v);
                            if (Number.isFinite(p) && r.avgCost > 0) setEditMarkup(String(Math.round(((p - r.avgCost) / r.avgCost) * 100)));
                          }}
                          className="h-9"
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
                          <MoneyInput
                            value={batchCost[r.product_id] ?? String(Math.round(r.avgCost))}
                            onValueChange={(v) => setBatchCost((p) => ({ ...p, [r.product_id]: v }))}
                            className="h-8 w-28 ml-auto text-right"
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
                          <MoneyInput
                            value={batchSell[r.product_id] ?? String(r.sell)}
                            onValueChange={(v) => setBatchSell((p) => ({ ...p, [r.product_id]: v }))}
                            className="h-8 w-32 ml-auto font-bold text-right"
                          />
                        ) : isEditing ? (
                          <MoneyInput
                            value={editPrice}
                            onValueChange={(v) => {
                              setEditPrice(v);
                              const p = Number(v);
                              if (Number.isFinite(p) && r.avgCost > 0) setEditMarkup(String(Math.round(((p - r.avgCost) / r.avgCost) * 100)));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEdit(r.product_id, r.avgCost, "price");
                              if (e.key === "Escape") cancelEdit();
                            }}
                            className="h-8 w-28 ml-auto text-right"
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
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
