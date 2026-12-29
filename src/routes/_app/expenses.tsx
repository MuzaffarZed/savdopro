import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Receipt, Trash2, User, Wallet } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { QuickExpenseDialog } from "@/components/expenses/QuickExpenseDialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { dayBoundsMs } from "@/lib/accounting";
import { fmtMoney, localDateISO } from "@/lib/format";
import {
  deleteLocalExpense,
  listLocalExpenses,
  listLocalPayments,
  listLocalReturns,
} from "@/lib/local-db";
import { useBusinessDayRollover } from "@/lib/use-business-day";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/expenses")({
  component: ExpensesPage,
});

function ExpensesPage() {
  const qc = useQueryClient();
  const [date, setDate] = useState(() => localDateISO());
  const currentBusinessDay = useBusinessDayRollover(date, setDate);
  const [scopeFilter, setScopeFilter] = useState<"all" | "company" | "personal">("all");
  const [addOpen, setAddOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [fromMs, toMs] = useMemo(() => dayBoundsMs(date), [date]);

  const { data: expenses = [] } = useQuery({
    queryKey: ["expenses", date],
    queryFn: () => listLocalExpenses({ fromTs: fromMs, toTs: toMs }),
  });

  const { data: payments = [] } = useQuery({
    queryKey: ["payments-history", date],
    queryFn: () => listLocalPayments({ fromTs: fromMs, toTs: toMs }),
  });

  const { data: returns = [] } = useQuery({
    queryKey: ["returns", date],
    queryFn: () => listLocalReturns({ fromTs: fromMs, toTs: toMs }),
  });

  const summary = useMemo(() => {
    const cashIn = payments
      .filter((p) => p.method === "cash")
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    const companyTotal = expenses
      .filter((e) => e.scope === "company")
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const personalTotal = expenses
      .filter((e) => e.scope === "personal")
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const cashRefundTotal = returns
      .filter((r) => r.refund_method === "cash_refund")
      .reduce((s, r) => s + Number(r.total_return || 0), 0);
    const netCashReady = cashIn - companyTotal - personalTotal - cashRefundTotal;
    return { cashIn, companyTotal, personalTotal, cashRefundTotal, netCashReady };
  }, [expenses, payments, returns]);

  const filtered = useMemo(
    () => expenses.filter((e) => scopeFilter === "all" || e.scope === scopeFilter),
    [expenses, scopeFilter]
  );

  const handleDelete = async () => {
    if (!deleteId) return;
    await deleteLocalExpense(deleteId);
    setDeleteId(null);
    await qc.invalidateQueries();
    toast.success("Rasxod o'chirildi");
  };

  return (
    <>
      <PageHeader
        title="Rasxodlar (Xarajatlar)"
        description="Ishxona budjeti (benzin/gaz/remont) va Ishchi shaxsiy xarajatlari alohida hisobda"
        action={
          <div className="flex items-center gap-2 flex-wrap">
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || currentBusinessDay)}
              className="h-8 w-36 text-xs"
            />
            <Button size="sm" onClick={() => setAddOpen(true)} className="gap-1.5 h-8 text-xs font-semibold">
              <Plus className="h-3.5 w-3.5" /> Rasxod qo'shish
            </Button>
          </div>
        }
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            label="Bugungi naqd tushum"
            value={fmtMoney(summary.cashIn)}
            hint={summary.cashRefundTotal > 0 ? `Naqd vozvrat: -${fmtMoney(summary.cashRefundTotal)}` : "Kassaga kirgan naqd"}
            icon={<Wallet className="h-4 w-4" />}
          />
          <StatCard
            label="Ishxona rasxodi"
            value={fmtMoney(summary.companyTotal)}
            hint="Benzin, gaz, remont (Budjetdan)"
            accent="warning"
            icon={<Building2 className="h-4 w-4" />}
          />
          <StatCard
            label="O'zim uchun (Shaxsiy)"
            value={fmtMoney(summary.personalTotal)}
            hint="Ishchi hisobidan (Budjetga kirmaydi)"
            accent="cyan"
            icon={<User className="h-4 w-4" />}
          />
          <StatCard
            label="Tayyor topshiriladigan pul"
            value={fmtMoney(summary.netCashReady)}
            hint="Naqd - Ishxona - O'zim"
            accent={summary.netCashReady >= 0 ? "success" : "destructive"}
            icon={<Receipt className="h-4 w-4" />}
          />
        </div>

        {/* Scope filter — wraps cleanly on 390px mobile without touching/clipping edges */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "all", label: `Barchasi (${expenses.length})` },
            {
              id: "company",
              label: `🏢 Ishxona uchun (${expenses.filter((e) => e.scope === "company").length})`,
            },
            {
              id: "personal",
              label: `👤 O'zim uchun (${expenses.filter((e) => e.scope === "personal").length})`,
            },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setScopeFilter(t.id as typeof scopeFilter)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                scopeFilter === t.id
                  ? "border-primary bg-primary/15 text-primary font-semibold"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-card overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Receipt className="h-8 w-8 mx-auto text-muted-foreground opacity-40" />
              <div className="text-sm font-medium text-muted-foreground">
                {date} sanasida rasxod kiritilmagan
              </div>
              <Button size="sm" variant="outline" onClick={() => setAddOpen(true)} className="gap-1.5">
                <Plus className="h-3.5 w-3.5" /> Birinchi rasxodni yozish
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border/60">
              {filtered.map((exp) => (
                <div key={exp.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[10px]",
                          exp.scope === "company"
                            ? "border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-400"
                            : "border-sky-500/40 bg-sky-500/12 text-sky-600 dark:text-sky-400"
                        )}
                      >
                        {exp.scope === "company" ? "🏢 Ishxona" : "👤 O'zim uchun"}
                      </Badge>
                      <span className="font-semibold text-sm">{exp.category}</span>
                      <span className="text-[11px] text-muted-foreground">· {exp.worker_name}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                      <span className="font-mono">
                        {new Date(exp.created_at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      {exp.note && <span>· {exp.note}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={cn(
                        "font-mono font-bold text-sm tabular-nums",
                        exp.scope === "company"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-sky-600 dark:text-sky-400"
                      )}
                    >
                      -{fmtMoney(exp.amount)}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => setDeleteId(exp.id)}
                      title="O'chirish"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <QuickExpenseDialog open={addOpen} onOpenChange={setAddOpen} onCreated={() => qc.invalidateQueries()} />

      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rasxodni o'chirish</AlertDialogTitle>
            <AlertDialogDescription>
              Bu rasxod o'chirilsa, kunlik hisobot va kassadagi qoldiq avtomatik qayta hisoblanadi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()} className="bg-destructive text-destructive-foreground">
              O'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
