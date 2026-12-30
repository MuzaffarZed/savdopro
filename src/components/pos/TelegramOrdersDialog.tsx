import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CalendarClock, Check, Copy, MapPin, ShoppingBag, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { fmtDate, fmtMoney, localDateISO } from "@/lib/format";
import { roundQty } from "@/lib/accounting";
import type { LocalCustomer, LocalTelegramOrder } from "@/lib/local-db";
import { cn } from "@/lib/utils";

function formatOrderDayLabel(deliveryDate?: string | null): string {
  if (!deliveryDate) return "Bugun";
  const today = localDateISO();
  const tomD = new Date();
  tomD.setDate(tomD.getDate() + 1);
  const tomorrow = localDateISO(tomD);
  if (deliveryDate === today) return "Bugun";
  if (deliveryDate === tomorrow) return "Ertaga";
  return deliveryDate;
}

export function TelegramOrdersDialog({
  open,
  onOpenChange,
  orders,
  customers = [],
  onAcceptToCart,
  onReject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: LocalTelegramOrder[];
  customers?: LocalCustomer[];
  onAcceptToCart: (order: LocalTelegramOrder) => void;
  onReject: (order: LocalTelegramOrder) => void;
}) {
  const [tab, setTab] = useState<"orders" | "loading">("orders");
  const [dayFilter, setDayFilter] = useState<"all" | "today" | "upcoming">("all");
  const todayIso = localDateISO();

  const filteredOrders = useMemo(() => {
    const base = orders.filter((ord) => {
      const d = ord.delivery_date || localDateISO(ord.created_at);
      if (dayFilter === "today") return d <= todayIso;
      if (dayFilter === "upcoming") return d > todayIso;
      return true;
    });
    return [...base].sort((a, b) => {
      const da = a.delivery_date || localDateISO(a.created_at);
      const db = b.delivery_date || localDateISO(b.created_at);
      if (da !== db) return da.localeCompare(db);
      return a.created_at.localeCompare(b.created_at);
    });
  }, [orders, dayFilter, todayIso]);

  const loadingSummary = useMemo(() => {
    const byProd = new Map<string, { name: string; unit: string; qty: number; sum: number }>();
    const custById = new Map(customers.map((c) => [c.id, c]));
    let grandTotal = 0;

    for (const ord of filteredOrders) {
      grandTotal += Number(ord.total_amount || 0);
      for (const it of ord.items) {
        const u = it.unit || "dona";
        const key = `${it.product_name}::${u}`;
        const cur = byProd.get(key) ?? { name: it.product_name, unit: u, qty: 0, sum: 0 };
        cur.qty = roundQty(cur.qty + Number(it.quantity || 0));
        cur.sum += Number(it.total_price || 0);
        byProd.set(key, cur);
      }
    }

    const rawStops = filteredOrders.map((ord) => {
      const c = custById.get(ord.customer_id);
      return {
        orderId: ord.id,
        name: ord.customer_name,
        phone: ord.customer_phone || c?.phone || "",
        address: c?.address || "",
        lat: c?.latitude ?? null,
        lng: c?.longitude ?? null,
        day: formatOrderDayLabel(ord.delivery_date),
        slot: ord.delivery_slot || "Istalgan vaqt",
        total: ord.total_amount,
      };
    });

    const withGps = rawStops.filter((s) => s.lat != null && s.lng != null);
    const noGps = rawStops.filter((s) => s.lat == null || s.lng == null);
    const orderedStops: typeof rawStops = [];
    if (withGps.length > 0) {
      const rem = [...withGps];
      let cur = rem.shift()!;
      orderedStops.push(cur);
      while (rem.length > 0) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < rem.length; i++) {
          const dx = (rem[i].lat! - cur.lat!) * 111;
          const dy = (rem[i].lng! - cur.lng!) * 85;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDist) {
            bestDist = d2;
            bestIdx = i;
          }
        }
        cur = rem.splice(bestIdx, 1)[0];
        orderedStops.push(cur);
      }
    }
    orderedStops.push(...noGps);

    return {
      items: Array.from(byProd.values()).sort((a, b) => b.qty - a.qty),
      stops: orderedStops,
      grandTotal,
    };
  }, [filteredOrders, customers]);

  const copyLoadingSheet = async () => {
    const lines = [
      `🚚 SAVDOPRO — YUKLASH VARAQASI (${dayFilter === "upcoming" ? "Ertangi+" : dayFilter === "today" ? "Bugun" : "Barchasi"})`,
      `Zakazlar: ${filteredOrders.length} ta · Summa: ${fmtMoney(loadingSummary.grandTotal)}`,
      ``,
      `📦 MASHINAGA ORTILADIGAN TOVARLAR:`,
      ...loadingSummary.items.map((it, idx) => `${idx + 1}. ${it.name}: ${it.qty} ${it.unit}`),
      ``,
      `📍 MARSHRUT (${loadingSummary.stops.length} do'kon):`,
      ...loadingSummary.stops.map(
        (s, idx) =>
          `${idx + 1}. ${s.name}${s.address ? ` (${s.address})` : ""} — ${s.day} · ${s.slot} (${fmtMoney(s.total)})`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("Yuklash varaqasi va marshrut nusxalandi!");
    } catch {
      toast.error("Nusxalab bo'lmadi");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-sky-400" />
            Telegramdan kelgan buyurtmalar ({orders.length})
          </DialogTitle>
          <DialogDescription className="text-xs">
            Rejalashtirilgan kun/vaqti bilan buyurtmalar va mashinaga umumiy yuklash varaqasi.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-border/60">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => setTab("orders")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-semibold transition-colors",
                tab === "orders" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Buyurtmalar ({filteredOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("loading")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 transition-colors",
                tab === "loading" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Truck className="h-3.5 w-3.5" /> Yuklash &amp; Marshrut
            </button>
          </div>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-[11px]">
            {(
              [
                { id: "all", label: "Hammasi" },
                { id: "today", label: "Bugun" },
                { id: "upcoming", label: "Ertaga+" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDayFilter(opt.id)}
                className={cn(
                  "px-2 py-0.5 rounded-md font-medium transition-colors",
                  dayFilter === opt.id
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            Tanlangan filtr bo&apos;yicha kutilayotgan Telegram buyurtmalar yo&apos;q.
          </div>
        ) : tab === "loading" ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  📦 Jami yuk ({loadingSummary.items.length} xil · {fmtMoney(loadingSummary.grandTotal)})
                </span>
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => void copyLoadingSheet()}>
                  <Copy className="h-3 w-3" /> Nusxalash
                </Button>
              </div>
              <div className="divide-y divide-border/50 rounded-lg border bg-background/80 text-xs">
                {loadingSummary.items.map((it) => (
                  <div key={`${it.name}::${it.unit}`} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{it.name}</span>
                    <span className="font-mono font-bold text-primary shrink-0">
                      {it.qty} {it.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-amber-500" />
                Yetkazish ketma-ketligi ({loadingSummary.stops.length} do&apos;kon)
              </div>
              <div className="divide-y rounded-xl border bg-card text-xs">
                {loadingSummary.stops.map((s, idx) => (
                  <div key={s.orderId} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {idx + 1}. {s.name}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">
                        {s.day} · {s.slot}
                        {s.address ? ` · ${s.address}` : ""}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-emerald-500 shrink-0">{fmtMoney(s.total)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredOrders.map((ord) => (
              <div key={ord.id} className="rounded-xl border border-sky-500/30 bg-sky-500/[0.04] p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate">{ord.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {ord.customer_phone || ""} · {fmtDate(ord.created_at)}
                    </div>
                    {(ord.delivery_date || ord.delivery_slot) && (
                      <div className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                        <CalendarClock className="h-3 w-3" />
                        {formatOrderDayLabel(ord.delivery_date)}
                        {ord.delivery_slot ? ` · ${ord.delivery_slot}` : ""}
                      </div>
                    )}
                  </div>
                  <Badge className="bg-sky-500/20 text-sky-400 border-sky-500/30 font-mono shrink-0">
                    {fmtMoney(ord.total_amount)}
                  </Badge>
                </div>
                <div className="rounded-lg border bg-card/80 p-2 space-y-1">
                  {ord.items.map((it, idx) => (
                    <div key={idx} className="flex justify-between">
                      <span>
                        {it.product_name} · <b>{it.quantity} {it.unit}</b>
                      </span>
                      <span className="font-mono">{fmtMoney(it.total_price)}</span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs text-rose-400 border-rose-500/30"
                    onClick={() => onReject(ord)}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" /> Rad etish
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() => onAcceptToCart(ord)}
                  >
                    <Check className="h-3.5 w-3.5" /> Savatga yuklash
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
