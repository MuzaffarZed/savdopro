import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CreditCard,
  Edit3,
  MessageSquare,
  Plus,
  Printer,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import { fmtDate, fmtMoney, localDateISO, newIdempotencyKey } from "@/lib/format";
import {
  deleteLocalDebtPayment,
  listLocalCustomers,
  listLocalPayments,
  processLocalDebtPayment,
  updateLocalDebtPayment,
} from "@/lib/local-db";
import { sendDeviceSms } from "@/lib/native-bridge";
import { dispatchNasiyaPaymentNotification } from "@/lib/nasiya-notify";
import { printDebtPaymentReceipt } from "@/lib/receipt";
import {
  enqueueAndSendTelegramMessage,
  formatPaymentReceiptMessage,
  getLocalCustomerTelegramLink,
  loadTelegramSettings,
} from "@/lib/telegram-service";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/payments")({
  component: PaymentsHistoryPage,
});

type PaymentRow = Awaited<ReturnType<typeof listLocalPayments>>[number];

function PaymentsHistoryPage() {
  const { profile } = useAuth();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState<"all" | "cash" | "click">("all");
  const [dateFilter, setDateFilter] = useState<string>("");

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCustomerId, setNewCustomerId] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newMethod, setNewMethod] = useState<"cash" | "click">("cash");
  const [newNote, setNewNote] = useState("");

  // Edit modal
  const [editTarget, setEditTarget] = useState<PaymentRow | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editMethod, setEditMethod] = useState<"cash" | "click">("cash");
  const [editNote, setEditNote] = useState("");

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<PaymentRow | null>(null);

  const { data: payments = [], isLoading } = useQuery({
    queryKey: ["payments-history"],
    queryFn: () => listLocalPayments(),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: () => listLocalCustomers(),
  });

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (methodFilter !== "all" && p.method !== methodFilter) return false;
      if (dateFilter) {
        const day = localDateISO(p.created_at);
        if (day !== dateFilter) return false;
      }
      if (q) {
        const cname = (p.customers?.name || p.customer_name || "").toLowerCase();
        const note = (p.note || "").toLowerCase();
        const wname = (p.worker_name || "").toLowerCase();
        if (!cname.includes(q) && !note.includes(q) && !wname.includes(q)) return false;
      }
      return true;
    });
  }, [payments, methodFilter, dateFilter, search]);

  const stats = useMemo(() => {
    let total = 0;
    let cash = 0;
    let click = 0;
    for (const p of filtered) {
      const a = Number(p.amount || 0);
      total += a;
      if (p.method === "click") click += a;
      else cash += a;
    }
    return { count: filtered.length, total, cash, click };
  }, [filtered]);

  const createMutation = useMutation({
    mutationFn: async () => {
      const amt = Number(newAmount);
      if (!newCustomerId) throw new Error("Mijozni tanlang");
      if (!(amt > 0)) throw new Error("To'lov summasi 0 dan katta bo'lishi kerak");
      const cust = customerMap.get(newCustomerId);
      const prevDebt = Number(cust?.balance || 0);
      const idem = newIdempotencyKey();
      const payment = await processLocalDebtPayment({
        customer_id: newCustomerId,
        amount: amt,
        method: newMethod,
        note: newNote.trim() || null,
        idempotency_key: idem,
      });
      return { payment, cust, prevDebt, amt, idem };
    },
    onSuccess: ({ cust, prevDebt, amt, idem }) => {
      toast.success("To'lov qo'shildi va saqlandi");
      if (cust) {
        const finalDebt = Math.max(0, prevDebt - amt);
        const debtCleared = Math.max(0, Math.min(Math.max(0, prevDebt), amt));
        const tgCfg = loadTelegramSettings();
        const tgLink = getLocalCustomerTelegramLink(cust.id);
        const hasTg = tgLink?.linkStatus === "linked" && !!tgLink.telegramChatId;
        if (hasTg && tgLink.telegramChatId && tgCfg.autoSendPayment !== false) {
          const text = formatPaymentReceiptMessage({
            paymentNumber: idem.slice(0, 8),
            date: new Date(),
            paymentMethod: newMethod === "cash" ? "Naqd" : "Click",
            paymentAmount: amt,
            previousBalance: prevDebt,
            currentBalance: finalDebt,
          });
          void enqueueAndSendTelegramMessage({
            customerId: cust.id,
            customerName: cust.name,
            paymentId: idem,
            eventType: "payment",
            telegramChatId: tgLink.telegramChatId,
            formattedText: text,
            idempotencyKey: `pay-${idem}`,
          }).catch(() => {});
        }
        void dispatchNasiyaPaymentNotification({
          shopName: "SavdoPro",
          cashierName: profile?.name,
          customerName: cust.name,
          customerPhone: cust.phone ?? undefined,
          paymentNo: idem,
          amountPaid: amt,
          previousDebt: prevDebt,
          debtCleared,
          finalDebt,
          paymentMethod: newMethod === "cash" ? "Naqd" : "Click",
          note: newNote.trim() || undefined,
          skipTelegram: hasTg,
        });
      }
      setCreateOpen(false);
      setNewCustomerId("");
      setNewAmount("");
      setNewNote("");
      void qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editTarget) throw new Error("To'lov tanlanmagan");
      const amt = Number(editAmount);
      if (!(amt > 0)) throw new Error("Summa 0 dan katta bo'lishi kerak");
      await updateLocalDebtPayment(editTarget.id, amt, editMethod, editNote.trim() || null);
    },
    onSuccess: () => {
      toast.success("To'lov yangilandi (backendga ham sinxronlanadi)");
      setEditTarget(null);
      void qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await deleteLocalDebtPayment(id);
    },
    onSuccess: () => {
      toast.success("To'lov o'chirildi va mijoz qarzi qayta hisoblandi");
      setDeleteTarget(null);
      void qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openEdit = (p: PaymentRow) => {
    setEditTarget(p);
    setEditAmount(String(p.amount));
    setEditMethod(p.method === "click" ? "click" : "cash");
    setEditNote(p.note || "");
  };

  return (
    <>
      <PageHeader
        title="To'lovlar tarixi"
        description="Barcha qarz to'lovlari — qo'shish, tahrirlash, o'chirish (CRUD)"
        action={
          <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            <span>Yangi to'lov</span>
          </Button>
        }
      />

      <div className="p-3 lg:p-6 space-y-4 max-w-5xl mx-auto w-full pb-24 lg:pb-8">
        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          <div className="rounded-xl border bg-card p-3 shadow-sm">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              To'lovlar soni
            </div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums">{stats.count}</div>
          </div>
          <div className="rounded-xl border border-emerald-500/25 bg-card p-3 shadow-sm">
            <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
              Jami tushum
            </div>
            <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-400">
              {fmtMoney(stats.total)}
            </div>
          </div>
          <div className="rounded-xl border bg-card p-3 shadow-sm">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold flex items-center gap-1">
              <Banknote className="h-3 w-3 text-emerald-400" /> Naqd
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums">
              {fmtMoney(stats.cash)}
            </div>
          </div>
          <div className="rounded-xl border bg-card p-3 shadow-sm">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold flex items-center gap-1">
              <CreditCard className="h-3 w-3 text-sky-400" /> Click
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-sky-400">
              {fmtMoney(stats.click)}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Mijoz ismi, izoh yoki sotuvchi..."
              className="pl-9 pr-8 h-9 text-sm"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1">
            {(["all", "cash", "click"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                size="sm"
                variant={methodFilter === m ? "default" : "outline"}
                onClick={() => setMethodFilter(m)}
                className="h-9 text-xs"
              >
                {m === "all" ? "Hammasi" : m === "cash" ? "Naqd" : "Click"}
              </Button>
            ))}
          </div>
          <Input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="w-[145px] h-9 text-xs"
          />
          {dateFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDateFilter("")}
              className="h-9 px-2 text-xs"
            >
              Tozalash
            </Button>
          )}
        </div>

        {/* List */}
        {isLoading ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Yuklanmoqda...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
            To'lovlar topilmadi
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((p) => {
              const cust = p.customer_id ? customerMap.get(p.customer_id) : undefined;
              const cname = p.customers?.name || cust?.name || p.customer_name || "Mijoz";
              const isDebtPayment = !p.sale_id;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border bg-card p-3 sm:p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-foreground break-words">{cname}</span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[10px]",
                          p.method === "click"
                            ? "border-sky-500/30 bg-sky-500/10 text-sky-400"
                            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                        )}
                      >
                        {p.method === "click" ? "Click" : "Naqd"}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {isDebtPayment ? "Qarz to'lovi" : "Sotuv ichida"}
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap font-mono">
                      <span>{fmtDate(p.created_at)}</span>
                      {p.worker_name && <span>· {p.worker_name}</span>}
                      {p.note && <span className="text-foreground/75">· {p.note}</span>}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/50">
                    <div className="text-base font-extrabold font-mono tabular-nums text-emerald-400">
                      {fmtMoney(p.amount)}
                    </div>
                    <div className="flex items-center gap-1">
                      {cust?.phone && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8 border-amber-500/30 text-amber-400"
                          title="SMS yuborish"
                          onClick={() => {
                            const txt = `[SavdoPro] To'lov: ${fmtMoney(p.amount)} (${p.method === "click" ? "Click" : "Naqd"}). Qolgan qarz: ${fmtMoney(Math.max(0, Number(cust.balance || 0)))}.`;
                            const res = sendDeviceSms(cust.phone!, txt, false);
                            if (!res.ok) toast.error(res.error || "SMS yuborib bo'lmadi");
                          }}
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-8 w-8"
                        title="Chek chop etish"
                        onClick={() =>
                          printDebtPaymentReceipt({
                            shop: "SavdoPro",
                            cashier: p.worker_name || profile?.name,
                            customer: cname,
                            amount: Number(p.amount),
                            debtCleared: Number(p.amount),
                            remainingDebt: Math.max(0, Number(cust?.balance || 0)),
                            method: p.method === "click" ? "Click" : "Naqd",
                            receiptNo: p.id.slice(0, 8),
                            note: p.note || undefined,
                            date: new Date(p.created_at),
                          })
                        }
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </Button>
                      {isDebtPayment ? (
                        <>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="h-8 w-8"
                            title="Tahrirlash"
                            onClick={() => openEdit(p)}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="h-8 w-8 border-destructive/30 text-destructive hover:bg-destructive/10"
                            title="O'chirish"
                            onClick={() => setDeleteTarget(p)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 px-2 text-[11px]"
                          title="Sotuv chekini ko'rish / bekor qilish"
                          asChild
                        >
                          <Link to="/sales/$id" params={{ id: p.sale_id! }}>
                            Chek
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="pt-2 text-center text-[11px] text-muted-foreground/60 font-mono">
          Dasturchi: MuzaffarZed
        </div>
      </div>

      {/* Create Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-primary" /> Yangi qarz to'lovi
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs">Mijoz</Label>
              <Select value={newCustomerId} onValueChange={setNewCustomerId}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue placeholder="Mijozni tanlang..." />
                </SelectTrigger>
                <SelectContent>
                  {customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} {Number(c.balance) > 0 ? `(Qarz: ${fmtMoney(c.balance)})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Summa (so'm)</Label>
              <MoneyInput
                showWords
                value={newAmount}
                onValueChange={setNewAmount}
                placeholder="100 000"
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">To'lov usuli</Label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={newMethod === "cash" ? "default" : "outline"}
                  onClick={() => setNewMethod("cash")}
                  className="h-9 text-xs gap-1.5"
                >
                  <Banknote className="h-3.5 w-3.5" /> Naqd
                </Button>
                <Button
                  type="button"
                  variant={newMethod === "click" ? "default" : "outline"}
                  onClick={() => setNewMethod("click")}
                  className="h-9 text-xs gap-1.5"
                >
                  <CreditCard className="h-3.5 w-3.5" /> Click
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Izoh (ixtiyoriy)</Label>
              <Input
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="Izoh..."
                className="h-9 text-sm"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Bekor
            </Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending || !newCustomerId || !newAmount}
            >
              Saqlash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={!!editTarget} onOpenChange={(v) => !v && setEditTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>To'lovni tahrirlash</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs">Summa (so'm)</Label>
              <MoneyInput
                showWords
                value={editAmount}
                onValueChange={setEditAmount}
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">To'lov usuli</Label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={editMethod === "cash" ? "default" : "outline"}
                  onClick={() => setEditMethod("cash")}
                  className="h-9 text-xs gap-1.5"
                >
                  <Banknote className="h-3.5 w-3.5" /> Naqd
                </Button>
                <Button
                  type="button"
                  variant={editMethod === "click" ? "default" : "outline"}
                  onClick={() => setEditMethod("click")}
                  className="h-9 text-xs gap-1.5"
                >
                  <CreditCard className="h-3.5 w-3.5" /> Click
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Izoh</Label>
              <Input
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              Bekor
            </Button>
            <Button onClick={() => editMutation.mutate()} disabled={editMutation.isPending}>
              Yangilash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>To'lovni o'chirish</AlertDialogTitle>
            <AlertDialogDescription>
              Ushbu {fmtMoney(deleteTarget?.amount)} lik to'lov o'chirilsinmi? Mijozning qarz balansi avtomatik qayta hisoblanadi va backendga sinxronlanadi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Ha, o'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
