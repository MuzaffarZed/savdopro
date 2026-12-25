import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/PageHeader";
import { fmtMoney, fmtNum, fmtDate, getProductUnit } from "@/lib/format";
import { parseNumericOrCalc, roundQty } from "@/lib/accounting";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Boxes, Infinity as InfinityIcon, Minus, Plus, Radio, Save, Search, Tag } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { usePricelist } from "@/lib/use-pricelist";
import {
  batchUpdateLocalStock,
  getPOSCatalog,
  listLocalBatches,
  listLocalWarehouses,
} from "@/lib/local-db";
import { smartSearchMatch } from "@/lib/search-utils";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/inventory")({ component: InventoryPage });

function InventoryPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"manual" | "batches">("manual");
  const [warehouseId, setWarehouseId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [draftStock, setDraftStock] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const { isSuperAdmin } = useAuth();
  const { defaultMarkup, overrides } = usePricelist();

  const { data: warehouses } = useQuery({
    queryKey: ["warehouses"],
    queryFn: listLocalWarehouses,
  });

  const { data: catalog = [] } = useQuery({
    queryKey: ["inventory-catalog", warehouseId],
    queryFn: () => getPOSCatalog(warehouseId === "all" ? undefined : warehouseId),
  });

  const { data: rows } = useQuery({
    queryKey: ["batches", warehouseId],
    queryFn: () => listLocalBatches(warehouseId === "all" ? undefined : warehouseId),
  });

  const filteredCatalog = useMemo(() => {
    if (!search.trim()) return catalog;
    return catalog.filter(
      (p) =>
        smartSearchMatch(p.name, search) ||
        (p.category && smartSearchMatch(p.category, search))
    );
  }, [catalog, search]);

  const effectiveQty = (productId: string, baseQty: number) => {
    if (draftStock[productId] === undefined) return baseQty;
    return roundQty(Math.max(0, parseNumericOrCalc(draftStock[productId], baseQty)));
  };

  const pendingChanges = useMemo(() => {
    const out: Array<{ id: string; stock_qty: number }> = [];
    for (const p of catalog) {
      if (draftStock[p.product_id] === undefined) continue;
      const next = roundQty(Math.max(0, parseNumericOrCalc(draftStock[p.product_id], p.total)));
      if (Math.abs(next - p.total) > 0.0001) {
        out.push({ id: p.product_id, stock_qty: next });
      }
    }
    return out;
  }, [catalog, draftStock]);

  const handleSaveStock = async () => {
    if (!pendingChanges.length) {
      toast.info("O'zgartirish yo'q");
      return;
    }
    setSaving(true);
    try {
      const count = await batchUpdateLocalStock(
        pendingChanges,
        warehouseId === "all" ? undefined : warehouseId
      );
      setDraftStock({});
      await qc.invalidateQueries();
      toast.success(`${count} ta mahsulot astatkasi saqlandi!`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const adjustDraft = (productId: string, baseQty: number, delta: number) => {
    const cur = effectiveQty(productId, baseQty);
    const next = roundQty(Math.max(0, cur + delta));
    setDraftStock((prev) => ({ ...prev, [productId]: String(next) }));
  };

  // Totals for Manual Astatka view
  const manualSummary = useMemo(() => {
    let costSum = 0;
    let sellSum = 0;
    let nonZeroCount = 0;
    for (const p of catalog) {
      const qty = effectiveQty(p.product_id, p.total);
      if (qty > 0) nonZeroCount += 1;
      costSum += qty * (p.minCost || 0);
      sellSum += qty * (p.sell_price || 0);
    }
    return { costSum: Math.round(costSum), sellSum: Math.round(sellSum), nonZeroCount };
  }, [catalog, draftStock]);

  const totalValue = (rows ?? []).reduce((a, r) => a + Number(r.remaining) * Number(r.cost_price), 0);
  const productAgg = new Map<string, { qty: number; value: number }>();
  (rows ?? []).forEach((r) => {
    const ex = productAgg.get(r.product_id) ?? { qty: 0, value: 0 };
    ex.qty += Number(r.remaining);
    ex.value += Number(r.remaining) * Number(r.cost_price);
    productAgg.set(r.product_id, ex);
  });
  const sellPriceFor = (productId: string, fallbackCost: number): number => {
    const agg = productAgg.get(productId);
    const avgCost = agg && agg.qty > 0 ? agg.value / agg.qty : fallbackCost;
    const ov = overrides[productId];
    if (ov?.price !== undefined) return Math.round(ov.price);
    const m = ov?.markup ?? defaultMarkup;
    return Math.round(avgCost * (1 + m / 100));
  };
  const totalSellValue = (rows ?? []).reduce(
    (a, r) => a + Number(r.remaining) * sellPriceFor(r.product_id, Number(r.cost_price)),
    0
  );

  return (
    <>
      <PageHeader
        title="Astatka (Qoldiqlar)"
        description={
          <span className="inline-flex items-center gap-1.5">
            Qo'lda tezkor qoldiq kiritish · 0 bo'lsa ham POS da cheksiz sotiladi{" "}
            <Radio className="h-3 w-3 text-success animate-pulse" />
          </span>
        }
        action={
          <div className="flex items-center gap-2 flex-wrap">
            {tab === "manual" && (
              <Button
                size="sm"
                onClick={() => void handleSaveStock()}
                disabled={saving || pendingChanges.length === 0}
                className="gap-1.5 font-semibold"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {saving ? "Saqlanmoqda..." : `Saqlash (${pendingChanges.length})`}
                </span>
              </Button>
            )}
            <Select value={warehouseId} onValueChange={setWarehouseId}>
              <SelectTrigger className="w-[150px] sm:w-[190px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Barcha sklatlar</SelectItem>
                {(warehouses ?? []).map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />

      <div className="p-3 lg:p-6 space-y-3 lg:space-y-4 pb-24 lg:pb-6">
        {/* Summary KPI cards */}
        <div className={`grid gap-3 ${isSuperAdmin ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}>
          <div className="rounded-lg border bg-card p-3.5 flex items-center gap-3">
            <Boxes className="h-5 w-5 text-primary shrink-0" />
            <div>
              <div className="text-xs text-muted-foreground">Astatkali tovarlar</div>
              <div className="text-lg font-semibold tabular-nums">
                {tab === "manual" ? `${manualSummary.nonZeroCount} / ${catalog.length} xil` : `${rows?.length ?? 0} ta partiya`}
              </div>
            </div>
          </div>
          {isSuperAdmin && (
            <div className="rounded-lg border bg-card p-3.5 flex items-center gap-3">
              <Boxes className="h-5 w-5 text-amber-400 shrink-0" />
              <div>
                <div className="text-xs text-muted-foreground">Qoldiq tannarx qiymati</div>
                <div className="text-lg font-semibold tabular-nums">
                  {fmtMoney(tab === "manual" ? manualSummary.costSum : totalValue)}
                </div>
              </div>
            </div>
          )}
          <div className="rounded-lg border bg-card p-3.5 flex items-center gap-3">
            <Tag className="h-5 w-5 text-success shrink-0" />
            <div>
              <div className="text-xs text-muted-foreground">Qoldiq sotuv qiymati</div>
              <div className="text-lg font-semibold tabular-nums text-emerald-400">
                {fmtMoney(tab === "manual" ? manualSummary.sellSum : totalSellValue)}
              </div>
            </div>
          </div>
        </div>

        {/* Mode switch + search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="inline-flex rounded-lg border bg-card p-1 w-fit">
            <button
              type="button"
              onClick={() => setTab("manual")}
              className={cn(
                "px-3 py-1.5 text-xs font-semibold rounded-md transition-colors",
                tab === "manual" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Qo'lda Astatka (Tez jadval)
            </button>
            <button
              type="button"
              onClick={() => setTab("batches")}
              className={cn(
                "px-3 py-1.5 text-xs font-semibold rounded-md transition-colors",
                tab === "batches" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              FIFO Partiyalar ({rows?.length ?? 0})
            </button>
          </div>

          {tab === "manual" && (
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Mahsulot qidirish..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-sm"
              />
            </div>
          )}
        </div>

        {tab === "manual" ? (
          <div className="rounded-lg border bg-card overflow-hidden">
            {pendingChanges.length > 0 && (
              <div className="flex items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-3 py-2 text-xs">
                <span className="font-medium text-primary">
                  {pendingChanges.length} ta mahsulot qoldig'i o'zgartirildi — saqlashni unutmang.
                </span>
                <Button size="sm" onClick={() => void handleSaveStock()} disabled={saving} className="h-7 px-2.5 text-xs">
                  <Save className="h-3 w-3 mr-1" /> Saqlash
                </Button>
              </div>
            )}

            {/* Mobile cards */}
            <div className="sm:hidden divide-y">
              {filteredCatalog.map((p, idx) => {
                const unit = getProductUnit(p.name, p.category, p.unit);
                const valStr = draftStock[p.product_id] ?? String(p.total);
                const curQty = effectiveQty(p.product_id, p.total);
                const dirty = draftStock[p.product_id] !== undefined && Math.abs(curQty - p.total) > 0.0001;
                return (
                  <div key={p.product_id} className={cn("px-3 py-2.5 space-y-2", dirty && "bg-primary/5")}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">
                          <span className="font-mono text-xs text-muted-foreground mr-1.5">#{idx + 1}</span>
                          {p.name}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          Narx: <span className="font-mono text-foreground">{fmtMoney(p.sell_price)}</span> ·{" "}
                          {curQty > 0 ? (
                            <span className="text-emerald-400 font-mono font-semibold">
                              Qiymati: {fmtMoney(curQty * p.sell_price)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5">
                              <InfinityIcon className="h-3 w-3" /> Cheksiz rejim
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 w-9 p-0 shrink-0"
                        onClick={() => adjustDraft(p.product_id, p.total, -1)}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={valStr}
                        onChange={(e) => setDraftStock((prev) => ({ ...prev, [p.product_id]: e.target.value }))}
                        className="h-9 font-mono font-bold text-center text-sm flex-1"
                        placeholder="0"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 w-9 p-0 shrink-0"
                        onClick={() => adjustDraft(p.product_id, p.total, 1)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 px-2 font-mono text-xs shrink-0"
                        onClick={() => adjustDraft(p.product_id, p.total, 10)}
                      >
                        +10
                      </Button>
                      <span className="text-xs text-muted-foreground w-10 text-right shrink-0">{unit}</span>
                    </div>
                  </div>
                );
              })}
              {filteredCatalog.length === 0 && (
                <div className="px-4 py-12 text-center text-sm text-muted-foreground">Mahsulot topilmadi</div>
              )}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm min-w-[700px]">
                <thead className="bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5 text-left w-10">#</th>
                    <th className="px-4 py-2.5 text-left">Mahsulot</th>
                    <th className="px-4 py-2.5 text-right">Sotuv narxi</th>
                    <th className="px-4 py-2.5 text-center w-64">Astatka (Qo'lda kiritish)</th>
                    <th className="px-4 py-2.5 text-right">Qoldiq qiymati</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredCatalog.map((p, idx) => {
                    const unit = getProductUnit(p.name, p.category, p.unit);
                    const valStr = draftStock[p.product_id] ?? String(p.total);
                    const curQty = effectiveQty(p.product_id, p.total);
                    const dirty = draftStock[p.product_id] !== undefined && Math.abs(curQty - p.total) > 0.0001;
                    return (
                      <tr key={p.product_id} className={cn(dirty && "bg-primary/5")}>
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{idx + 1}</td>
                        <td className="px-4 py-2 font-medium">
                          {p.name}
                          <span className="ml-1.5 text-xs text-muted-foreground">({unit})</span>
                        </td>
                        <td className="px-4 py-2 text-right font-mono">{fmtMoney(p.sell_price)}</td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 w-8 p-0"
                              onClick={() => adjustDraft(p.product_id, p.total, -1)}
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={valStr}
                              onChange={(e) => setDraftStock((prev) => ({ ...prev, [p.product_id]: e.target.value }))}
                              className="h-8 w-24 text-center font-mono font-bold"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 w-8 p-0"
                              onClick={() => adjustDraft(p.product_id, p.total, 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 px-2 font-mono text-xs"
                              onClick={() => adjustDraft(p.product_id, p.total, 10)}
                            >
                              +10
                            </Button>
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-400">
                          {curQty > 0 ? fmtMoney(curQty * p.sell_price) : "∞ Cheksiz"}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCatalog.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                        Mahsulot topilmadi
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border bg-card overflow-hidden">
            {/* Mobile FIFO cards */}
            <div className="sm:hidden divide-y">
              {(rows ?? []).map((r) => {
                const p = r.products as unknown as { name: string; category: string | null; unit?: string | null } | null;
                const w = r.warehouses as unknown as { name: string } | null;
                const unit = getProductUnit(p?.name, p?.category, p?.unit);
                return (
                  <div key={r.id} className="px-3 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-sm truncate">{p?.name ?? "—"}</div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {w?.name ?? "—"} · {fmtDate(r.created_at)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm font-semibold">
                          {fmtNum(r.remaining)}{" "}
                          <span className="text-[11px] text-muted-foreground font-normal">{unit}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          / {fmtNum(r.quantity)} {unit}
                        </div>
                      </div>
                    </div>
                    {isSuperAdmin && (
                      <div className="mt-1 flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground">
                          Tannarx: <span className="font-mono text-foreground">{fmtMoney(r.cost_price)}</span>
                        </span>
                        <span className="font-mono font-semibold">{fmtMoney(Number(r.remaining) * Number(r.cost_price))}</span>
                      </div>
                    )}
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className="text-muted-foreground">
                        Sotuv:{" "}
                        <span className="font-mono text-foreground">{fmtMoney(sellPriceFor(r.product_id, Number(r.cost_price)))}</span>
                      </span>
                      <span className="font-mono font-semibold text-success">
                        {fmtMoney(Number(r.remaining) * sellPriceFor(r.product_id, Number(r.cost_price)))}
                      </span>
                    </div>
                  </div>
                );
              })}
              {(rows ?? []).length === 0 && (
                <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                  FIFO xarid partiyalari yo'q. Qo'lda astatka uchun yuqoridagi &quot;Qo'lda Astatka&quot; bo'limidan foydalaning.
                </div>
              )}
            </div>
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm min-w-[760px]">
                <thead className="bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Mahsulot</th>
                    <th className="px-4 py-2.5 text-left">Sklad</th>
                    <th className="px-4 py-2.5 text-right hidden md:table-cell">Boshlang'ich</th>
                    <th className="px-4 py-2.5 text-right">Qoldiq</th>
                    {isSuperAdmin && <th className="px-4 py-2.5 text-right">Tannarx</th>}
                    {isSuperAdmin && <th className="px-4 py-2.5 text-right">Qiymati</th>}
                    <th className="px-4 py-2.5 text-right">Sotuv narxi</th>
                    <th className="px-4 py-2.5 text-right">Sotuv qiymati</th>
                    <th className="px-4 py-2.5 text-left hidden md:table-cell">Yaratilgan</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(rows ?? []).map((r) => {
                    const p = r.products as unknown as { name: string; category: string | null; unit?: string | null } | null;
                    const w = r.warehouses as unknown as { name: string } | null;
                    const unit = getProductUnit(p?.name, p?.category, p?.unit);
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-medium">{p?.name ?? "—"}</td>
                        <td className="px-4 py-2.5 text-muted-foreground">{w?.name ?? "—"}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-muted-foreground hidden md:table-cell">
                          {fmtNum(r.quantity)} {unit}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold">
                          {fmtNum(r.remaining)}{" "}
                          <span className="text-xs text-muted-foreground font-normal">{unit}</span>
                        </td>
                        {isSuperAdmin && <td className="px-4 py-2.5 text-right font-mono">{fmtMoney(r.cost_price)}</td>}
                        {isSuperAdmin && (
                          <td className="px-4 py-2.5 text-right font-mono">
                            {fmtMoney(Number(r.remaining) * Number(r.cost_price))}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono">
                          {fmtMoney(sellPriceFor(r.product_id, Number(r.cost_price)))}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-success">
                          {fmtMoney(Number(r.remaining) * sellPriceFor(r.product_id, Number(r.cost_price)))}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground hidden md:table-cell">
                          {fmtDate(r.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                  {(rows ?? []).length === 0 && (
                    <tr>
                      <td colSpan={isSuperAdmin ? 9 : 7} className="px-4 py-12 text-center text-muted-foreground">
                        FIFO xarid partiyalari yo'q.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
