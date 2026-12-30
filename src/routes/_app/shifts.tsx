import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useOpenShifts } from "@/lib/use-active-shift";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { StatCard } from "@/components/layout/StatCard";
import { Calculator, Clock, Play, Square, Banknote, CreditCard, AlertCircle, ShoppingCart, ChevronDown, Trash2, Sparkles } from "lucide-react";
import { CashCounterDialog } from "@/components/cash/CashCounterDialog";
import { toast } from "sonner";
import { fmtMoney, fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import {
  closeLocalShift,
  computeShiftLiveStats,
  deleteLocalShift,
  listLocalExpenses,
  listLocalPayments,
  listLocalReturns,
  listLocalShifts,
  listLocalWarehouses,
  openLocalShift,
} from "@/lib/local-db";
import { analyzeShiftReconciliation } from "@/lib/offline-ai";

export const Route = createFileRoute("/_app/shifts")({ component: ShiftsPage });

function ShiftsPage() {
  const { user, profile, isSuperAdmin } = useAuth();
  const qc = useQueryClient();
  const { data: openShifts } = useOpenShifts();
  const [openDlg, setOpenDlg] = useState(false);
  const [openingCash, setOpeningCash] = useState("0");
  const [warehouseId, setWarehouseId] = useState("");
  const [closingCash, setClosingCash] = useState("");
  const [closeDlg, setCloseDlg] = useState(false);
  const [counterExpectedCash, setCounterExpectedCash] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [closingShift, setClosingShift] = useState<{ id: string; opening_cash: number; warehouse_name?: string } | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggleExpand = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }));

  const { data: warehouses } = useQuery({
    queryKey: ["warehouses-shift"],
    queryFn: listLocalWarehouses,
  });

  const { data: shifts } = useQuery({
    queryKey: ["shifts-history"],
    queryFn: listLocalShifts,
  });
  const { data: shiftExpenses = [] } = useQuery({
    queryKey: ["shifts-expenses"],
    queryFn: () => listLocalExpenses(),
  });
  const { data: shiftReturns = [] } = useQuery({
    queryKey: ["shifts-returns"],
    queryFn: () => listLocalReturns(),
  });
  const { data: shiftPayments = [] } = useQuery({
    queryKey: ["shifts-payments"],
    queryFn: () => listLocalPayments(),
  });

  const getShiftDiffAnalysis = (
    openedAt: string,
    closedAt: string | null | undefined,
    expectedCashVal: number,
    closingCashVal: number
  ) => {
    const startMs = new Date(openedAt).getTime();
    const endMs = closedAt ? new Date(closedAt).getTime() : Date.now() + 60_000;
    const inWin = (iso: string) => {
      const t = new Date(iso).getTime();
      return t >= startMs && t <= endMs;
    };
    return analyzeShiftReconciliation({
      expectedCash: expectedCashVal,
      closingCash: closingCashVal,
      expenses: shiftExpenses.filter((e) => !e.deleted_at && inWin(e.created_at)),
      returns: shiftReturns.filter((r) => !r.deleted_at && inWin(r.created_at)),
      payments: shiftPayments.filter((p) => !p.deleted_at && inWin(p.created_at)),
    });
  };

  const fetchLive = (shiftId: string) => computeShiftLiveStats(shiftId);

  const { data: liveByShift } = useQuery({
    queryKey: ["shift-live-multi", (openShifts ?? []).map((s) => s.id).join(",")],
    queryFn: async () => {
      const map: Record<string, Awaited<ReturnType<typeof fetchLive>>> = {};
      for (const sh of openShifts ?? []) {
        map[sh.id] = await fetchLive(sh.id);
      }
      return map;
    },
    enabled: (openShifts?.length ?? 0) > 0,
  });

  const openShift = useMutation({
    mutationFn: async () => {
      const wh = warehouses?.find((w) => w.id === warehouseId) ?? warehouses?.[0];
      if (!wh) throw new Error("Sklad tanlang");
      await openLocalShift({
        branch_id: wh.branch_id ?? null,
        warehouse_id: wh.id,
        opening_cash: Number(openingCash || 0),
        user_id: user?.id ?? "local-owner",
        cashier_name: profile?.name ?? "Egasi",
      });
    },
    onSuccess: () => { toast.success("Smena ochildi"); setOpenDlg(false); qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const closeShift = useMutation({
    mutationFn: async () => {
      const target = closingShift;
      if (!target) throw new Error("Smena tanlanmagan");
      await closeLocalShift(target.id, Number(closingCash || 0), note || null);
    },
    onSuccess: () => { toast.success("Smena yopildi"); setCloseDlg(false); setClosingCash(""); setNote(""); setClosingShift(null); qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteShift = useMutation({
    mutationFn: (shiftId: string) => deleteLocalShift(shiftId),
    onSuccess: () => { toast.success("Smena o'chirildi"); qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const groupedShifts = (() => {
    const map = new Map<string, any[]>();
    (shifts ?? []).forEach((sh: any) => {
      const day = new Date(sh.opened_at).toLocaleDateString("uz-UZ", { year: "numeric", month: "long", day: "2-digit", weekday: "short" });
      const arr = map.get(day) ?? [];
      arr.push(sh);
      map.set(day, arr);
    });
    return Array.from(map.entries());
  })();

  const closingLive = closingShift ? liveByShift?.[closingShift.id] : null;
  const expectedCash = closingShift ? Number(closingShift.opening_cash) + (closingLive?.cash ?? 0) : 0;

  const firstOpenShift = (openShifts ?? [])[0];

  const openCloseDialog = (sh: { id: string; opening_cash: number; warehouse_name?: string }) => {
    const live = liveByShift?.[sh.id];
    setClosingShift(sh);
    setClosingCash(String(Number(sh.opening_cash) + (live?.cash ?? 0)));
    setCloseDlg(true);
  };

  return (
    <>
      <PageHeader title="Smena (Kassa)" description="Smena boshlash, yopish va sotuv hisoboti" action={
        <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
          <Button variant="outline" onClick={() => setOpenDlg(true)} className="w-full sm:w-auto">
            <Play className="h-4 w-4 mr-1.5" /> Smena ochish
          </Button>
          <Button
            variant="destructive"
            disabled={!firstOpenShift}
            onClick={() => {
              if (!firstOpenShift) return;
              const wh = firstOpenShift.warehouse_name ?? "—";
              openCloseDialog({ id: firstOpenShift.id, opening_cash: Number(firstOpenShift.opening_cash), warehouse_name: wh });
            }}
            className="w-full sm:w-auto"
          >
            <Square className="h-4 w-4 mr-1.5" /> Smenani yopish
          </Button>
        </div>
      } />

      <div className="p-3 lg:p-6 space-y-4 pb-24 lg:pb-6">
        {(openShifts?.length ?? 0) > 0 ? (
          <div className="space-y-3">
            {(openShifts ?? []).map((sh) => {
              const wh = sh.warehouse_name ?? "—";
              const stats = liveByShift?.[sh.id];
              const exp = Number(sh.opening_cash) + (stats?.cash ?? 0);
              return (
                <div key={sh.id} className="rounded-lg border border-success/30 bg-success/5 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-sm">
                      <Clock className="h-4 w-4 text-success" />
                      <span className="font-medium">{wh}</span>
                      <span className="text-muted-foreground">— {fmtDate(sh.opened_at)}</span>
                    </div>
                    <Button size="sm" variant="destructive" onClick={() => openCloseDialog({ id: sh.id, opening_cash: Number(sh.opening_cash), warehouse_name: wh })}>
                      <Square className="h-4 w-4 mr-1.5" /> Shu smenani yopish
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                    <StatCard label="Sotuvlar" value={String(stats?.count ?? 0)} icon={<ShoppingCart className="h-4 w-4" />} />
                    <StatCard label="Tushum" value={fmtMoney(stats?.sales ?? 0)} icon={<Banknote className="h-4 w-4" />} />
                    <StatCard label="Naqd" value={fmtMoney(stats?.cash ?? 0)} icon={<Banknote className="h-4 w-4" />} accent="success" />
                    <StatCard label="Click" value={fmtMoney(stats?.click ?? 0)} icon={<CreditCard className="h-4 w-4" />} />
                    <StatCard label="Qarz" value={fmtMoney(stats?.debt ?? 0)} icon={<AlertCircle className="h-4 w-4" />} accent="warning" />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <div>
                      Ochilish naqdi: <span className="font-mono">{fmtMoney(sh.opening_cash)}</span> · Kutilayotgan kassa:{" "}
                      <span className="font-mono font-semibold text-foreground">{fmtMoney(exp)}</span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] gap-1"
                      onClick={() => setCounterExpectedCash(exp)}
                    >
                      <Calculator className="h-3 w-3" /> Pul sanash
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Hozir ochiq smena yo'q. Sotuv qilish uchun filial/sklad smenasini oching.
          </div>
        )}
        <div className="rounded-lg border bg-card overflow-hidden">
          <div className="border-b px-4 py-2.5 text-sm font-semibold">Smena tarixi</div>
          <div className="divide-y">
            {groupedShifts.map(([day, list]) => {
              const sumSales = list.reduce((a, s) => a + Number(s.total_sales || 0), 0);
              return (
                <div key={day}>
                  <div className="bg-muted/30 px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground flex items-center justify-between">
                    <span>{day} · {list.length} smena</span>
                    <span className="font-mono text-foreground">{fmtMoney(sumSales)}</span>
                  </div>
                  <div className="divide-y">
                    {list.map((sh: any) => {
                      const wh = (sh.warehouses as unknown as { name: string } | null)?.name;
                      const diff = Number(sh.difference ?? 0);
                      const isOpen = expanded[sh.id];
                      return (
                        <div key={sh.id}>
                          <button onClick={() => toggleExpand(sh.id)} className="w-full text-left px-3 py-2.5 hover:bg-accent/40 transition-colors flex items-center gap-2">
                            <ChevronDown className={cn("h-4 w-4 text-muted-foreground shrink-0 transition-transform", isOpen && "rotate-180")} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-sm truncate">{sh.cashier_name ?? "—"}</span>
                                {wh && <span className="text-xs text-muted-foreground truncate">· {wh}</span>}
                                <span className={cn("rounded px-1.5 py-0.5 text-[10px] uppercase", sh.status === "open" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>{sh.status}</span>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {new Date(sh.opened_at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" })} → {sh.closed_at ? new Date(sh.closed_at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" }) : "ochiq"}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono font-semibold text-sm">{fmtMoney(sh.total_sales)}</div>
                              {sh.difference != null && (
                                <div className={cn("font-mono text-[11px]", diff < 0 ? "text-destructive" : diff > 0 ? "text-success" : "text-muted-foreground")}>
                                  {diff > 0 ? "+" : ""}{fmtMoney(diff)}
                                </div>
                              )}
                            </div>
                          </button>
                          {isOpen && (
                            <div className="px-3 pb-3 pt-1 space-y-2 bg-muted/10">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Naqd</div><div className="font-mono font-semibold">{fmtMoney(sh.total_cash)}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Click</div><div className="font-mono font-semibold">{fmtMoney(sh.total_click)}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-warning/80">Qarz</div><div className="font-mono font-semibold text-warning">{fmtMoney(sh.total_debt)}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Sotuvlar</div><div className="font-mono font-semibold">{sh.sales_count ?? 0}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Boshlang'ich</div><div className="font-mono">{fmtMoney(sh.opening_cash)}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Kutilgan</div><div className="font-mono">{sh.expected_cash != null ? fmtMoney(sh.expected_cash) : "—"}</div></div>
                                <div className="rounded bg-card border px-2 py-1.5"><div className="text-muted-foreground">Haqiqiy</div><div className="font-mono">{sh.closing_cash != null ? fmtMoney(sh.closing_cash) : "—"}</div></div>
                                <div className={cn("rounded border px-2 py-1.5", diff < 0 ? "bg-destructive/10 border-destructive/30" : diff > 0 ? "bg-success/10 border-success/30" : "bg-card")}>
                                  <div className="text-muted-foreground">Farq</div>
                                  <div className={cn("font-mono font-semibold", diff < 0 ? "text-destructive" : diff > 0 ? "text-success" : "")}>{sh.difference != null ? fmtMoney(diff) : "—"}</div>
                                </div>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                Ochildi: {fmtDate(sh.opened_at)}{sh.closed_at ? ` · Yopildi: ${fmtDate(sh.closed_at)}` : ""}
                              </div>
                              {sh.difference != null && Math.abs(diff) >= 1000 && (() => {
                                const ai = getShiftDiffAnalysis(
                                  sh.opened_at,
                                  sh.closed_at,
                                  Number(sh.expected_cash ?? 0),
                                  Number(sh.closing_cash ?? 0)
                                );
                                if (ai.status === "ok" || ai.clues.length === 0) return null;
                                return (
                                  <div className="rounded-md border border-primary/30 bg-primary/5 px-2.5 py-2 text-[11px] space-y-1">
                                    <div className="font-semibold text-primary flex items-center gap-1">
                                      <Sparkles className="h-3 w-3 shrink-0" />
                                      AI tahlili: {ai.headline}
                                    </div>
                                    <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                                      {ai.clues.map((c, idx) => <li key={idx}>{c}</li>)}
                                    </ul>
                                  </div>
                                );
                              })()}
                              {sh.note && <div className="text-xs rounded bg-card border px-2 py-1.5"><span className="text-muted-foreground">Izoh: </span>{sh.note}</div>}
                              {isSuperAdmin && (
                                <div className="flex justify-end pt-1">
                                  <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                      <Button size="sm" variant="outline" className="text-destructive hover:text-destructive">
                                        <Trash2 className="h-3.5 w-3.5 mr-1" /> O'chirish
                                      </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle>Smenani o'chirish?</AlertDialogTitle>
                                        <AlertDialogDescription>
                                          Smena tarixdan olib tashlanadi. Sotuvlar va to'lovlar saqlanib qoladi (faqat smena bog'lanishi uziladi). Ushbu amalni qaytarib bo'lmaydi.
                                        </AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>Bekor</AlertDialogCancel>
                                        <AlertDialogAction onClick={() => deleteShift.mutate(sh.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">O'chirish</AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {(shifts ?? []).length === 0 && <div className="px-4 py-12 text-center text-sm text-muted-foreground">Smenalar yo'q</div>}
          </div>
        </div>
      </div>

      <Dialog open={openDlg} onOpenChange={setOpenDlg}>
        <DialogContent>
          <DialogHeader><DialogTitle>Smena ochish</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Sklad / Filial *</Label>
              <Select value={warehouseId} onValueChange={setWarehouseId}>
                <SelectTrigger><SelectValue placeholder="Tanlang" /></SelectTrigger>
                <SelectContent>{(warehouses ?? []).map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Boshlang'ich naqd</Label>
              <MoneyInput showWords value={openingCash} onValueChange={setOpeningCash} />
            </div>
          </div>
          <DialogFooter><Button onClick={() => openShift.mutate()} disabled={openShift.isPending || !warehouseId}>Ochish</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closeDlg} onOpenChange={setCloseDlg}>
        <DialogContent>
          <DialogHeader><DialogTitle>Smenani yopish{closingShift?.warehouse_name ? ` — ${closingShift.warehouse_name}` : ""}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="rounded-md bg-muted/40 p-3 text-sm space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">Boshlang'ich</span><span className="font-mono">{fmtMoney(closingShift?.opening_cash ?? 0)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Naqd kirim</span><span className="font-mono">{fmtMoney(closingLive?.grossCash ?? closingLive?.cash ?? 0)}</span></div>
              {(closingLive?.expenses ?? 0) > 0 && (
                <div className="flex justify-between text-amber-600 dark:text-amber-400">
                  <span>Rasxodlar</span>
                  <span className="font-mono">-{fmtMoney(closingLive?.expenses ?? 0)}</span>
                </div>
              )}
              {(closingLive?.cashRefunds ?? 0) > 0 && (
                <div className="flex justify-between text-rose-600 dark:text-rose-400">
                  <span>Naqd vozvrat</span>
                  <span className="font-mono">-{fmtMoney(closingLive?.cashRefunds ?? 0)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold border-t pt-1"><span>Kutilayotgan kassa</span><span className="font-mono">{fmtMoney(expectedCash)}</span></div>
            </div>
            <div className="space-y-1.5"><Label>Haqiqiy kassada *</Label><MoneyInput showWords value={closingCash} onValueChange={setClosingCash} /></div>
            <div className="space-y-1.5"><Label>Izoh</Label><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ixtiyoriy" /></div>
            {closingCash !== "" && Number.isFinite(Number(closingCash)) && (
              <div className="space-y-2">
                <div className={cn("rounded-md p-2.5 text-sm flex justify-between", Number(closingCash) - expectedCash < 0 ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success")}>
                  <span>Farq</span><span className="font-mono font-semibold">{fmtMoney(Number(closingCash) - expectedCash)}</span>
                </div>
                {closingShift && Math.abs(Number(closingCash) - expectedCash) >= 1000 && (() => {
                  const fullShift = (openShifts ?? []).find((s) => s.id === closingShift.id);
                  const ai = getShiftDiffAnalysis(
                    fullShift?.opened_at || new Date(Date.now() - 86_400_000).toISOString(),
                    null,
                    expectedCash,
                    Number(closingCash)
                  );
                  if (ai.status === "ok" || ai.clues.length === 0) return null;
                  return (
                    <div
                      data-testid="shift-close-ai-explain"
                      className="rounded-md border border-primary/35 bg-primary/5 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="font-semibold text-primary flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        <span>AI Kassa Farqi Tahlili: {ai.headline}</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-muted-foreground">
                        {ai.clues.map((c, idx) => <li key={idx}>{c}</li>)}
                      </ul>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseDlg(false)}>Bekor</Button>
            <Button variant="destructive" onClick={() => closeShift.mutate()} disabled={closeShift.isPending || closingCash === "" || !Number.isFinite(Number(closingCash))}>Yopish</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CashCounterDialog
        open={counterExpectedCash !== null}
        onOpenChange={(v) => !v && setCounterExpectedCash(null)}
        expectedCash={counterExpectedCash ?? 0}
        label="Kutilayotgan kassa"
      />
    </>
  );
}