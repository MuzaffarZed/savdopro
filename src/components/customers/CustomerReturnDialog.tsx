import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/ui/money-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { evaluateCalcExpression, roundQty } from "@/lib/accounting";
import { fmtMoney, getProductUnit } from "@/lib/format";
import {
  createLocalReturn,
  getPOSCatalog,
  listLocalSales,
  type LocalSale,
} from "@/lib/local-db";
import { notifyBossTelegramEvent } from "@/lib/telegram-service";
import { cn } from "@/lib/utils";

interface DraftReturnRow {
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
}

export function CustomerReturnDialog({
  customer,
  open,
  onOpenChange,
  onCompleted,
}: {
  customer: { id: string; name: string; balance: number } | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCompleted?: () => void | Promise<void>;
}) {
  const [rows, setRows] = useState<DraftReturnRow[]>([]);
  const [refundMethod, setRefundMethod] = useState<"debt_reduce" | "cash_refund">("debt_reduce");
  const [note, setNote] = useState("");
  const [pickProductId, setPickProductId] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: catalog = [] } = useQuery({
    queryKey: ["pos-catalog"],
    queryFn: () => getPOSCatalog(),
    enabled: open,
  });

  const { data: recentSales = [] } = useQuery({
    queryKey: ["return-recent-sales", customer?.id],
    queryFn: async () => {
      if (!customer?.id) return [];
      return (await listLocalSales({ customerId: customer.id })).slice(0, 5);
    },
    enabled: open && Boolean(customer?.id),
  });

  useEffect(() => {
    if (open && customer) {
      setRows([]);
      setRefundMethod(Number(customer.balance) > 0 ? "debt_reduce" : "cash_refund");
      setNote("");
      setPickProductId("");
    }
  }, [open, customer?.id]);

  const loadFromSale = (sale: LocalSale) => {
    const nextRows: DraftReturnRow[] = sale.items.map((it) => ({
      product_id: it.product_id,
      product_name: it.product_name,
      unit: it.unit || "dona",
      quantity: it.quantity,
      unit_price: it.sell_price,
    }));
    setRows(nextRows);
    toast.info(`#${sale.id.slice(0, 6)} sotuvdan ${nextRows.length} xil mahsulot yuklandi — qaytarilgan sonini kiriting`);
  };

  const addCatalogProduct = (pid: string) => {
    const prod = catalog.find((p) => p.product_id === pid);
    if (!prod) return;
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.product_id === pid);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, quantity: roundQty(r.quantity + 1) } : r));
      }
      return [
        ...prev,
        {
          product_id: prod.product_id,
          product_name: prod.name,
          unit: getProductUnit(prod.name, prod.category, prod.unit),
          quantity: 1,
          unit_price: prod.sell_price,
        },
      ];
    });
    setPickProductId("");
  };

  const totalReturn = useMemo(
    () => rows.reduce((s, r) => s + Math.round(roundQty(r.quantity) * Math.max(0, r.unit_price)), 0),
    [rows]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    const valid = rows.filter((r) => r.quantity > 0 && r.unit_price >= 0);
    if (valid.length === 0 || totalReturn <= 0) {
      toast.error("Kamida 1 ta mahsulot va summani kiriting");
      return;
    }
    setSaving(true);
    try {
      const created = await createLocalReturn({
        customer_id: customer.id,
        refund_method: refundMethod,
        items: valid.map((r) => ({
          product_id: r.product_id,
          quantity: r.quantity,
          unit_price: r.unit_price,
          unit: r.unit,
        })),
        note: note.trim() || null,
      });
      const itemsText = created.items
        .map((it) => `• ${it.product_name}: ${it.quantity} ${it.unit} × ${fmtMoney(it.unit_price)}`)
        .join("\n");
      notifyBossTelegramEvent("TOVAR QAYTARILDI (VOZVRAT)", [
        `🏪 Mijoz: ${created.customer_name}`,
        `👤 Xodim: ${created.worker_name}`,
        `💳 Turi: ${created.refund_method === "debt_reduce" ? "Qarzdan ayirish" : "Naqd pul qaytarish"}`,
        `💰 Jami summa: ${fmtMoney(created.total_return)}`,
        itemsText,
        ...(created.note ? [`📝 Sabab: ${created.note}`] : []),
      ]);
      toast.success(`Vozvrat saqlandi: ${fmtMoney(created.total_return)}`);
      onOpenChange(false);
      await onCompleted?.();
    } catch (err) {
      toast.error((err as Error).message || "Xatolik");
    } finally {
      setSaving(false);
    }
  };

  if (!customer) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-amber-400" />
            Vozvrat (Tovar qaytarish) — {customer.name}
          </DialogTitle>
          <DialogDescription>
            Qaytarilgan tovar omborga qo'shiladi; summani mijoz qarzidan ayirish yoki naqd qaytarish mumkin
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          {recentSales.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                Oxirgi xaridlaridan 1 bosishda yuklash:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentSales.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => loadFromSale(s)}
                    className="rounded-lg border border-border bg-muted/40 hover:border-primary/50 px-2.5 py-1 text-[11px] font-mono transition-colors"
                  >
                    {new Date(s.created_at).toLocaleDateString("uz-UZ")} · {s.items.length} xil · {fmtMoney(s.total_sale)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">Katalogdan mahsulot qo'shish</Label>
            <Select value={pickProductId} onValueChange={addCatalogProduct}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Mahsulot tanlang..." />
              </SelectTrigger>
              <SelectContent>
                {catalog.map((p) => (
                  <SelectItem key={p.product_id} value={p.product_id}>
                    {p.name} ({fmtMoney(p.sell_price)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {rows.length > 0 && (
            <div className="space-y-2">
              {rows.map((r, idx) => (
                <div key={`${r.product_id}::${r.unit}`} className="rounded-xl border border-border bg-muted/30 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">{r.product_name}</span>
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-muted-foreground hover:text-destructive p-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 items-end">
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Qaytgan soni ({r.unit})</Label>
                      <div className="flex items-center gap-1 mt-0.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 w-7 p-0"
                          onClick={() =>
                            setRows((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, quantity: Math.max(0, roundQty(x.quantity - 1)) } : x
                              )
                            )
                          }
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Input
                          type="number"
                          inputMode="decimal"
                          value={r.quantity}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            setRows((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, quantity: Number.isFinite(n) && n >= 0 ? roundQty(n) : 0 } : x
                              )
                            );
                          }}
                          className="h-7 text-center font-mono text-xs px-1"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 w-7 p-0"
                          onClick={() =>
                            setRows((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, quantity: roundQty(x.quantity + 1) } : x))
                            )
                          }
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Narx (1 {r.unit})</Label>
                      <MoneyInput
                        allowCalc
                        value={String(r.unit_price)}
                        onValueChange={(raw) => {
                          const v = evaluateCalcExpression(raw);
                          if (v !== null) {
                            setRows((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, unit_price: Math.max(0, Math.round(v)) } : x))
                            );
                          }
                        }}
                        className="h-7 text-xs text-right mt-0.5"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setRefundMethod("debt_reduce")}
              className={cn(
                "rounded-xl border p-2.5 text-left text-xs transition-colors",
                refundMethod === "debt_reduce"
                  ? "border-primary bg-primary/12 text-primary font-semibold"
                  : "border-border bg-card text-muted-foreground"
              )}
            >
              <div>Qarzdan ayirish</div>
              <div className="text-[10px] font-normal opacity-80">Mijoz qarzi kamayadi</div>
            </button>
            <button
              type="button"
              onClick={() => setRefundMethod("cash_refund")}
              className={cn(
                "rounded-xl border p-2.5 text-left text-xs transition-colors",
                refundMethod === "cash_refund"
                  ? "border-amber-500/60 bg-amber-500/12 text-amber-400 font-semibold"
                  : "border-border bg-card text-muted-foreground"
              )}
            >
              <div>Naqd pul qaytarish</div>
              <div className="text-[10px] font-normal opacity-80">Kassadan naqd beriladi</div>
            </button>
          </div>

          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Sababi (ixtiyoriy: yaroqsiz / ortiqcha / almashtirish)..."
            className="h-9 text-xs"
          />

          <div className="rounded-xl border border-border bg-muted/40 p-3 flex items-center justify-between text-xs">
            <span className="text-muted-foreground font-medium">Jami vozvrat summasi:</span>
            <span className="font-mono font-bold text-base text-primary">{fmtMoney(totalReturn)}</span>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Bekor
            </Button>
            <Button type="submit" disabled={saving || totalReturn <= 0}>
              {saving ? "Saqlanmoqda..." : "Vozvratni saqlash"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
