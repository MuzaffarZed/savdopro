import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check, ShoppingBag, Trash2 } from "lucide-react";
import { fmtDate, fmtMoney } from "@/lib/format";
import type { LocalTelegramOrder } from "@/lib/local-db";

export function TelegramOrdersDialog({
  open,
  onOpenChange,
  orders,
  onAcceptToCart,
  onReject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: LocalTelegramOrder[];
  onAcceptToCart: (order: LocalTelegramOrder) => void;
  onReject: (order: LocalTelegramOrder) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-sky-400" />
            Telegramdan kelgan buyurtmalar ({orders.length})
          </DialogTitle>
          <DialogDescription className="text-xs">
            Mijozlar bot orqali yuborgan zakazlarni 1 bosishda kassadagi savatga yuklang.
          </DialogDescription>
        </DialogHeader>

        {orders.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            Hozircha kutilayotgan yangi Telegram buyurtmalar yo'q.
          </div>
        ) : (
          <div className="space-y-3">
            {orders.map((ord) => (
              <div key={ord.id} className="rounded-xl border border-sky-500/30 bg-sky-500/[0.04] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm">{ord.customer_name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {ord.customer_phone || ""} · {fmtDate(ord.created_at)}
                    </div>
                  </div>
                  <Badge className="bg-sky-500/20 text-sky-300 border-sky-500/30 font-mono">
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
