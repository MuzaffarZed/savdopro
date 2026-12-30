import { useMemo, useState } from "react";
import { Calculator, RotateCcw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const DENOMINATIONS = [200_000, 100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000];

interface CashCounterDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  expectedCash: number;
  label?: string;
}

export function CashCounterDialog({
  open,
  onOpenChange,
  expectedCash,
  label = "Tayyor topshiriladigan pul",
}: CashCounterDialogProps) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [coinsExtra, setCoinsExtra] = useState("");

  const countedCash = useMemo(() => {
    let total = 0;
    for (const d of DENOMINATIONS) {
      const c = Number(counts[d] || 0);
      if (Number.isFinite(c) && c > 0) total += Math.round(c) * d;
    }
    const extra = Number(coinsExtra || 0);
    if (Number.isFinite(extra) && extra > 0) total += extra;
    return total;
  }, [counts, coinsExtra]);

  const diff = countedCash - Math.round(expectedCash || 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-3 border-b bg-card/60">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Calculator className="h-4 w-4 text-primary" />
            Kechki Kassa Kupyura Sanagich
          </DialogTitle>
          <DialogDescription className="text-xs">
            Qo&apos;lingizdagi naqd kupyuralar sonini kiriting — {label.toLowerCase()} bilan farq darhol chiqadi.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            {DENOMINATIONS.map((d) => {
              const cnt = Number(counts[d] || 0);
              const sub = Number.isFinite(cnt) && cnt > 0 ? Math.round(cnt) * d : 0;
              return (
                <div key={d} className="rounded-lg border bg-card px-2.5 py-2 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-bold text-foreground">{fmtMoney(d)}</span>
                    {sub > 0 && (
                      <span className="font-mono text-[11px] font-semibold text-primary">
                        {fmtMoney(sub)}
                      </span>
                    )}
                  </div>
                  <Input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    placeholder="0 dona"
                    value={counts[d] ?? ""}
                    onChange={(e) => setCounts((prev) => ({ ...prev, [d]: e.target.value }))}
                    className="h-8 text-xs font-mono"
                  />
                </div>
              );
            })}
          </div>

          <div className="rounded-lg border bg-card px-3 py-2 space-y-1">
            <div className="text-xs font-medium text-muted-foreground">Mayda tanga / boshqa naqd (so&apos;m)</div>
            <MoneyInput
              value={coinsExtra}
              onValueChange={setCoinsExtra}
              placeholder="0"
              className="h-8 text-xs"
            />
          </div>

          <div className="rounded-xl border bg-muted/30 p-3 space-y-1.5 text-xs font-mono">
            <div className="flex justify-between">
              <span className="text-muted-foreground font-sans">{label}:</span>
              <span className="font-bold">{fmtMoney(expectedCash)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground font-sans">Qo&apos;lda sanalgan naqd:</span>
              <span className="font-bold text-foreground">{fmtMoney(countedCash)}</span>
            </div>
            <div
              className={cn(
                "flex justify-between pt-1.5 border-t font-bold text-sm",
                diff === 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : diff > 0
                    ? "text-sky-600 dark:text-sky-400"
                    : "text-rose-600 dark:text-rose-400"
              )}
            >
              <span className="font-sans">Farq:</span>
              <span>
                {diff === 0
                  ? "0 so'm (Tepa-teng ✓)"
                  : diff > 0
                    ? `+${fmtMoney(diff)} (Ortiqcha)`
                    : `${fmtMoney(diff)} (Kamomad!)`}
              </span>
            </div>
          </div>
        </div>

        <DialogFooter className="px-4 py-3 border-t bg-card/60 flex items-center justify-between gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs"
            onClick={() => {
              setCounts({});
              setCoinsExtra("");
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Tozalash
          </Button>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            Tayyor
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
