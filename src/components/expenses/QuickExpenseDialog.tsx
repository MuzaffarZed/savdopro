import { useState } from "react";
import { Building2, Fuel, Receipt, User, Wrench } from "lucide-react";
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
import { evaluateCalcExpression } from "@/lib/accounting";
import { fmtMoney } from "@/lib/format";
import { createLocalExpense } from "@/lib/local-db";
import { notifyBossTelegramEvent } from "@/lib/telegram-service";
import { cn } from "@/lib/utils";

const COMPANY_PRESETS = ["Benzin / Gaz", "Mashina remonti", "Yuk tushirish", "Soliq / Ijara", "Boshqa"];
const PERSONAL_PRESETS = ["Ovqat / Tushlik", "Shaxsiy avans", "Yo'l haqi", "Boshqa"];

export function QuickExpenseDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated?: () => void | Promise<void>;
}) {
  const [scope, setScope] = useState<"company" | "personal">("company");
  const [category, setCategory] = useState("Benzin / Gaz");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const presets = scope === "company" ? COMPANY_PRESETS : PERSONAL_PRESETS;

  const handleScopeSwitch = (next: "company" | "personal") => {
    setScope(next);
    setCategory(next === "company" ? COMPANY_PRESETS[0] : PERSONAL_PRESETS[0]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = evaluateCalcExpression(amount);
    const num = Math.round(parsed ?? 0);
    if (!Number.isFinite(num) || num <= 0) {
      toast.error("Rasxod summasini kiriting");
      return;
    }
    setSaving(true);
    try {
      const created = await createLocalExpense({
        scope,
        category,
        amount: num,
        note: note.trim() || null,
      });
      notifyBossTelegramEvent("RASXOD YOZILDI", [
        `👤 Xodim: ${created.worker_name}`,
        `🏷️ Turi: ${created.scope === "company" ? "🏢 Ishxona uchun (Budjetdan)" : "👤 O'zim uchun (Shaxsiy)"}`,
        `📂 Sabab: ${created.category}`,
        `💰 Summa: ${fmtMoney(created.amount)}`,
        ...(created.note ? [`📝 Izoh: ${created.note}`] : []),
      ]);
      toast.success(
        `${created.scope === "company" ? "Ishxona" : "Shaxsiy"} rasxod saqlandi: ${fmtMoney(created.amount)}`
      );
      setAmount("");
      setNote("");
      onOpenChange(false);
      await onCreated?.();
    } catch (err) {
      toast.error((err as Error).message || "Xatolik");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            Rasxod (Xarajat) yozish
          </DialogTitle>
          <DialogDescription>
            Ishxona xarajati ishxona budjetidan, shaxsiy xarajat esa ishchining o'z hisobidan ayriladi
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-3.5">
          {/* 2 ta aniq tur: Ishxona uchun vs O'zim uchun */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleScopeSwitch("company")}
              className={cn(
                "rounded-xl border p-3 text-left transition-colors active:scale-[0.98]",
                scope === "company"
                  ? "border-amber-500/60 bg-amber-500/12 ring-1 ring-amber-500/30"
                  : "border-border bg-muted/30 hover:border-amber-500/40"
              )}
            >
              <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm text-amber-600 dark:text-amber-400">
                <Building2 className="h-4 w-4 shrink-0" />
                Ishxona uchun
              </div>
              <div className="mt-1 text-[10px] text-muted-foreground leading-snug">
                Benzin, gaz, remont, yuk — ishxona budjetiga o'tadi
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleScopeSwitch("personal")}
              className={cn(
                "rounded-xl border p-3 text-left transition-colors active:scale-[0.98]",
                scope === "personal"
                  ? "border-sky-500/60 bg-sky-500/12 ring-1 ring-sky-500/30"
                  : "border-border bg-muted/30 hover:border-sky-500/40"
              )}
            >
              <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm text-sky-600 dark:text-sky-400">
                <User className="h-4 w-4 shrink-0" />
                O'zim uchun
              </div>
              <div className="mt-1 text-[10px] text-muted-foreground leading-snug">
                Ovqat, shaxsiy pul — ishchi hisobiga, budjetga kirmaydi
              </div>
            </button>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Sababi (1 bosishda tanlang)</Label>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setCategory(p)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                    category === p
                      ? "border-primary bg-primary/15 text-primary font-semibold"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  )}
                >
                  {p.includes("Benzin") && <Fuel className="h-3 w-3" />}
                  {p.includes("Remont") && <Wrench className="h-3 w-3" />}
                  {p}
                </button>
              ))}
            </div>
            <Input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Yoki sababini yozing..."
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Summa (so'm) *</Label>
            <MoneyInput
              allowCalc
              showWords
              value={amount}
              onValueChange={setAmount}
              placeholder="80 000"
              autoFocus
              className="font-bold text-base"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Izoh (ixtiyoriy)</Label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Masalan: Labo metan / moy almashtirish..."
              className="h-9 text-xs"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Bekor
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saqlanmoqda..." : "Saqlash"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
