import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, ChevronUp, ChevronsUpDown, Loader2, UserCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fmtDate, fmtMoney, fmtNum, getProductUnit } from "@/lib/format";
import { safeNumber } from "@/lib/accounting";
import {
  assignLocalSaleCustomer,
  createLocalCustomer,
  listLocalCustomers,
  listUnassignedLocalSales,
  type LocalCustomer,
  type LocalSale,
} from "@/lib/local-db";
import { createSearchMatcher, matchPhone } from "@/lib/search-utils";
import { cn } from "@/lib/utils";

interface UnassignedSalesRepairProps {
  compact?: boolean;
  className?: string;
}

/**
 * Mijoz biriktirilmagan eski sotuvlarni alohida ko'rsatib,
 * har birini o'z mijoziga biriktirish paneli.
 * Barcha sotuvlarga mijoz berilgach avtomatik yashiriladi.
 */
export function UnassignedSalesRepair({ compact = false, className }: UnassignedSalesRepairProps) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(!compact);
  const [selectedBySale, setSelectedBySale] = useState<Record<string, string>>({});
  const [openPopoverSaleId, setOpenPopoverSaleId] = useState<string | null>(null);
  const [addForSaleId, setAddForSaleId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newOpening, setNewOpening] = useState("");

  const { data: unassigned = [] } = useQuery({
    queryKey: ["unassigned-sales"],
    queryFn: listUnassignedLocalSales,
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const assignMut = useMutation({
    mutationFn: async ({ saleId, customerId }: { saleId: string; customerId: string }) => {
      return assignLocalSaleCustomer(saleId, customerId);
    },
    onSuccess: async (updated) => {
      setSelectedBySale((prev) => {
        const next = { ...prev };
        delete next[updated.id];
        return next;
      });
      await qc.invalidateQueries();
      toast.success(`Sotuv "${updated.customer_name ?? "mijoz"}" ga biriktirildi!`, {
        description: "Mijoz qarzi va kunlik jadval avtomatik yangilandi.",
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createCustMut = useMutation({
    mutationFn: async () => {
      if (!newName.trim()) throw new Error("Mijoz ismini kiriting");
      return createLocalCustomer({
        name: newName.trim(),
        phone: newPhone.trim() || null,
        opening_balance: safeNumber(newOpening, 0),
      });
    },
    onSuccess: async (created: LocalCustomer) => {
      await qc.invalidateQueries({ queryKey: ["customers"] });
      if (addForSaleId) {
        setSelectedBySale((prev) => ({ ...prev, [addForSaleId]: created.id }));
      }
      setNewName("");
      setNewPhone("");
      setNewOpening("");
      setAddForSaleId(null);
      toast.success(`"${created.name}" qo'shildi`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (unassigned.length === 0) return null;

  return (
    <div className={cn("rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 space-y-2.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-semibold text-amber-700 dark:text-amber-300">
              Mijoz biriktirilmagan {unassigned.length} ta sotuv topildi
            </div>
            <p className="text-[11px] text-amber-700/80 dark:text-amber-200/80">
              Eski mijozsiz sotuvlar aralashib ketmasligi uchun har birini o'z mijoziga biriktiring.
            </p>
          </div>
        </div>
        {compact && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setExpanded((v) => !v)}
            className="h-8 text-xs border-amber-500/50 bg-background/60 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 gap-1 shrink-0"
          >
            {expanded ? "Yopish" : `Ajratish (${unassigned.length})`}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </Button>
        )}
      </div>

      {expanded && (
        <div className="space-y-2 pt-1">
          {unassigned.map((s: LocalSale, idx: number) => {
            const pickedId = selectedBySale[s.id] ?? "";
            const pickedCust = customers.find((c) => c.id === pickedId) ?? null;
            const isSavingThis = assignMut.isPending && assignMut.variables?.saleId === s.id;

            return (
              <div
                key={s.id}
                className="rounded-lg border border-amber-500/30 bg-card/95 p-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-mono font-bold px-1.5 py-0.5 text-[11px]">
                      #{idx + 1}
                    </span>
                    <span className="font-mono text-muted-foreground">{fmtDate(s.created_at)}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-primary tabular-nums">{fmtMoney(s.total_sale)}</span>
                    {s.remaining_debt > 0 ? (
                      <span className="text-[11px] text-rose-400">Qarz: {fmtMoney(s.remaining_debt)}</span>
                    ) : (
                      <span className="text-[11px] text-emerald-400">To'langan</span>
                    )}
                  </div>
                </div>

                {(s.items?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1 text-[11px] text-muted-foreground">
                    {s.items.map((it) => (
                      <span key={it.id} className="rounded bg-muted/70 px-1.5 py-0.5 font-mono">
                        {it.product_name} × {fmtNum(it.quantity)} {getProductUnit(it.product_name, it.category, it.unit)}
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                    <Popover
                      open={openPopoverSaleId === s.id}
                      onOpenChange={(v) => setOpenPopoverSaleId(v ? s.id : null)}
                    >
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          role="combobox"
                          className={cn(
                            "h-10 flex-1 justify-between text-xs px-2.5 min-w-0",
                            !pickedCust && "border-amber-500/50 text-amber-700 dark:text-amber-300"
                          )}
                        >
                          <span className="truncate">
                            {pickedCust ? pickedCust.name : "Mijozni tanlang..."}
                          </span>
                          <ChevronsUpDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-60" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[290px] p-0" align="start">
                        <Command
                          filter={(val, q) => {
                            if (!q) return 1;
                            const c = customers.find((x) => x.id === val);
                            if (!c) return 0;
                            return createSearchMatcher(q)(c.name) || matchPhone(c.phone, q) ? 1 : 0;
                          }}
                        >
                          <CommandInput placeholder="Mijoz ismi yoki telefoni..." />
                          <CommandList>
                            <CommandEmpty>Mijoz topilmadi</CommandEmpty>
                            <CommandGroup>
                              {customers.map((c) => (
                                <CommandItem
                                  key={c.id}
                                  value={c.id}
                                  onSelect={() => {
                                    setSelectedBySale((prev) => ({ ...prev, [s.id]: c.id }));
                                    setOpenPopoverSaleId(null);
                                  }}
                                >
                                  <Check className={cn("mr-2 h-3.5 w-3.5", pickedId === c.id ? "opacity-100" : "opacity-0")} />
                                  <div className="flex-1 min-w-0 truncate">
                                    <div className="text-xs font-medium truncate">{c.name}</div>
                                    {c.phone && <div className="text-[10px] text-muted-foreground">{c.phone}</div>}
                                  </div>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>

                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      title="Yangi mijoz yaratish"
                      onClick={() => setAddForSaleId(s.id)}
                    >
                      <UserPlus className="h-4 w-4" />
                    </Button>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    disabled={!pickedId || isSavingThis}
                    onClick={() => assignMut.mutate({ saleId: s.id, customerId: pickedId })}
                    className="h-10 gap-1.5 font-semibold shrink-0"
                  >
                    {isSavingThis ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="h-3.5 w-3.5" />
                    )}
                    <span>Biriktirish</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!addForSaleId} onOpenChange={(v) => !v && setAddForSaleId(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Yangi mijoz qo'shish</DialogTitle>
            <DialogDescription>Yaratilgach shu sotuvga tanlanadi</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createCustMut.mutate();
            }}
            className="space-y-3"
          >
            <div>
              <Label className="text-xs">Mijoz ismi *</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ali Valiyev"
                required
                autoFocus
                className="text-base"
              />
            </div>
            <div>
              <Label className="text-xs">Telefon</Label>
              <Input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+998 90 ..."
                className="text-base"
              />
            </div>
            <div>
              <Label className="text-xs">Boshlang'ich qarzi (ixtiyoriy)</Label>
              <MoneyInput
                allowNegative
                showWords
                value={newOpening}
                onValueChange={setNewOpening}
                placeholder="0"
                className="text-base"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddForSaleId(null)}>
                Bekor
              </Button>
              <Button type="submit" disabled={createCustMut.isPending}>
                {createCustMut.isPending ? "Saqlanmoqda..." : "Qo'shish"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
