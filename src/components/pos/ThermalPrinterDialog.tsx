import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Bluetooth, Printer, RefreshCw, CheckCircle2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  getSavedThermalPrinter,
  isAndroidNativeApp,
  listBluetoothPrinters,
  printThermalEscPos,
  saveThermalPrinterConfig,
  type BluetoothPrinterInfo,
} from "@/lib/native-bridge";
import { buildEscPosSaleReceipt } from "@/lib/receipt";

export function ThermalPrinterDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [printers, setPrinters] = useState<BluetoothPrinterInfo[]>([]);
  const [saved, setSaved] = useState<BluetoothPrinterInfo | null>(null);
  const [widthCols, setWidthCols] = useState<32 | 48>(32);

  const refresh = () => {
    const s = getSavedThermalPrinter();
    setSaved(s);
    if (s?.width === 48) setWidthCols(48);
    setPrinters(listBluetoothPrinters());
  };

  useEffect(() => {
    if (open) refresh();
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5 text-primary" />
            Bluetooth Termoprinter (58mm / 80mm)
          </DialogTitle>
          <DialogDescription className="text-xs">
            Ulangan Bluetooth chek printerni tanlang — sotuvdan so'ng 1 soniyada qog'oz chek chiqadi.
          </DialogDescription>
        </DialogHeader>

        {!isAndroidNativeApp() ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
            To'g'ridan-to'g'ri Bluetooth ESC/POS printer faqat <b>SavdoPro Android APK</b> ilovasida ishlaydi (kompyuter brauzerida standart tizim chop etish oynasi ishlatiladi).
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-xl border bg-muted/20 p-3">
              <div>
                <div className="text-muted-foreground">Joriy printer:</div>
                <div className="font-semibold text-sm flex items-center gap-1.5">
                  {saved?.address ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      {saved.name} ({saved.width || 32} ustun)
                    </>
                  ) : (
                    "Tanlanmagan (Standart PDF chop etish)"
                  )}
                </div>
              </div>
              {saved?.address && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-rose-400"
                  onClick={() => {
                    saveThermalPrinterConfig("", "", 32);
                    refresh();
                    toast.info("Bluetooth printer uzildi");
                  }}
                  title="Uzish"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="font-medium">Qog'oz eni:</span>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant={widthCols === 32 ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => {
                    setWidthCols(32);
                    if (saved?.address) saveThermalPrinterConfig(saved.name, saved.address, 32);
                  }}
                >
                  58mm (32 ustun)
                </Button>
                <Button
                  size="sm"
                  variant={widthCols === 48 ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => {
                    setWidthCols(48);
                    if (saved?.address) saveThermalPrinterConfig(saved.name, saved.address, 48);
                  }}
                >
                  80mm (48 ustun)
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="font-semibold flex items-center gap-1.5">
                <Bluetooth className="h-3.5 w-3.5 text-sky-400" />
                Telefon Bluetoothidagi qurilmalar ({printers.length})
              </span>
              <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={refresh}>
                <RefreshCw className="h-3 w-3" /> Yangilash
              </Button>
            </div>

            <div className="rounded-xl border divide-y max-h-48 overflow-y-auto">
              {printers.length === 0 ? (
                <div className="p-4 text-center text-muted-foreground">
                  Ulangan qurilma topilmadi. Avval telefon Bluetooth sozlamalarida printerni ulab (Pair) oling.
                </div>
              ) : (
                printers.map((p) => {
                  const isSel = saved?.address === p.address;
                  return (
                    <button
                      key={p.address}
                      type="button"
                      onClick={() => {
                        saveThermalPrinterConfig(p.name, p.address, widthCols);
                        refresh();
                        toast.success(`Printer saqlandi: ${p.name}`);
                      }}
                      className="w-full p-2.5 flex items-center justify-between hover:bg-accent text-left"
                    >
                      <div>
                        <div className="font-semibold">{p.name}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{p.address}</div>
                      </div>
                      {isSel && <Badge className="bg-emerald-500/20 text-emerald-400">Tanlangan</Badge>}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Yopish
              </Button>
              {saved?.address && (
                <Button
                  size="sm"
                  onClick={() => {
                    const testEsc = buildEscPosSaleReceipt(
                      {
                        shop: "SavdoPro",
                        branch: "Sinov Cheki",
                        date: new Date(),
                        cashier: "Muzaffar",
                        customer: "Sinov Mijoz",
                        items: [{ name: "Tuxum D1", qty: 10, price: 1500, unit: "dona" }],
                        total: 15000,
                        paid: 15000,
                        debt: 0,
                        method: "Naqd",
                        receiptNo: "TEST01",
                      },
                      widthCols
                    );
                    const res = printThermalEscPos(testEsc, saved.address);
                    if (!res.ok) toast.error(res.error || "Chop etib bo'lmadi");
                    else toast.info("Printerni tekshiring...");
                  }}
                >
                  Sinov chek chiqarish
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
