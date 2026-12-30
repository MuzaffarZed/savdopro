import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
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
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Database,
  Download,
  Upload,
  Loader2,
  ShieldCheck,
  Wifi,
  WifiOff,
  RotateCcw,
  RefreshCw,
  Globe,
} from "lucide-react";
import {
  exportFullBackup,
  getLocalDBStats,
  restoreFullBackup,
  revertCloudImportKeepLocal,
  type SavdoProBackupBundle,
} from "@/lib/local-db";
import { pullCatalogFromNetwork, pushLocalChangesToNetwork } from "@/lib/network-sync";
import { saveExportBlob } from "@/lib/native-bridge";
import { fmtDate, localDateISO } from "@/lib/format";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function BackupAndImportDialog({ open, onOpenChange }: Props) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [syncingWeb, setSyncingWeb] = useState(false);
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false);

  const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

  const { data: stats, refetch } = useQuery({
    queryKey: ["local-db-stats"],
    queryFn: getLocalDBStats,
    enabled: open,
  });

  const handleSyncWithWeb = async () => {
    setSyncingWeb(true);
    try {
      await pushLocalChangesToNetwork({ silent: true });
      const res = await pullCatalogFromNetwork();
      await qc.invalidateQueries();
      await refetch();
      toast.success("Sayt va ilova bazasi birlashtirildi!", {
        description: `${res.productsMerged} mahsulot · ${res.customersMerged} mijoz · ${res.salesMerged ?? 0} sotuv · ${res.paymentsMerged ?? 0} to'lov`,
      });
    } catch (err) {
      toast.error("Sinxronlashda xatolik", { description: (err as Error).message });
    } finally {
      setSyncingWeb(false);
    }
  };

  const handleRevertCloudImport = async () => {
    setConfirmRevertOpen(false);
    setReverting(true);
    try {
      const res = await revertCloudImportKeepLocal();
      await qc.invalidateQueries();
      await refetch();
      toast.success("Saytdan kelgan ma'lumotlar tozalandi! O'z sotuvlaringiz tiklandi.", {
        description: `O'chirildi: ${res.removedSales} sotuv, ${res.removedPayments} to'lov, ${res.removedCustomers} mijoz. Qoldi: ${res.keptSales} ta o'zingizning sotuvingiz.`,
      });
    } catch (err) {
      toast.error("Tozalashda xatolik", { description: (err as Error).message });
    } finally {
      setReverting(false);
    }
  };

  const handleExportJson = async () => {
    setExporting(true);
    try {
      const bundle = await exportFullBackup();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" });
      const fname = `SavdoPro_Zaxira_${localDateISO()}.json`;
      await saveExportBlob(blob, fname, "application/json");
      toast.success("Zaxira fayli saqlandi!", { description: fname });
    } catch (err) {
      toast.error("Zaxira saqlashda xato", { description: (err as Error).message });
    } finally {
      setExporting(false);
    }
  };

  const handleRestoreFile = async (file: File) => {
    setRestoring(true);
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as SavdoProBackupBundle;
      const res = await restoreFullBackup(parsed, "merge");
      await qc.invalidateQueries();
      await refetch();
      toast.success("Zaxira muvaffaqiyatli tiklandi!", {
        description: `${res.counts.customers ?? 0} mijoz · ${res.counts.products ?? 0} mahsulot`,
      });
    } catch (err) {
      toast.error("Fayldan tiklash xatosi", { description: (err as Error).message });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg max-h-[90vh] overflow-y-auto overflow-x-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Database className="h-5 w-5 text-primary" />
            Mustaqil Mahalliy Baza va Zaxira
          </DialogTitle>
          <DialogDescription>
            Ilova telefoningiz ichida 100% internetsiz ishlaydi. Bu yerdan ma'lumotlar zaxirasini olish yoki saytdan 1 marta ko'chirib olish mumkin.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Status card */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <ShieldCheck className="h-4 w-4" /> Mustaqil Rejim (100% Oflayn Tayyor)
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                {isOnline ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-amber-400" />}
                {isOnline ? "Internet bor" : "Internetsiz"}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center pt-1">
              <div className="rounded-lg bg-card/80 border p-2">
                <div className="text-[10px] text-muted-foreground">Mahsulot</div>
                <div className="font-mono font-bold text-sm">{stats?.productsCount ?? 0}</div>
              </div>
              <div className="rounded-lg bg-card/80 border p-2">
                <div className="text-[10px] text-muted-foreground">Belgilangan</div>
                <div className="font-mono font-bold text-sm text-amber-400">{stats?.pinnedCount ?? 0}</div>
              </div>
              <div className="rounded-lg bg-card/80 border p-2">
                <div className="text-[10px] text-muted-foreground">Mijozlar</div>
                <div className="font-mono font-bold text-sm">{stats?.customersCount ?? 0}</div>
              </div>
              <div className="rounded-lg bg-card/80 border p-2">
                <div className="text-[10px] text-muted-foreground">Sotuvlar</div>
                <div className="font-mono font-bold text-sm text-emerald-400">{stats?.salesCount ?? 0}</div>
              </div>
            </div>
            {stats?.lastBackupAt && (
              <div className="text-[11px] text-emerald-400">
                Oxirgi zaxira: <span className="font-mono">{fmtDate(stats.lastBackupAt)}</span>
              </div>
            )}
            {stats?.lastImport && (
              <div className="text-[11px] text-muted-foreground">
                Oxirgi saytdan ko'chirish: <span className="font-mono">{fmtDate(stats.lastImport)}</span>
              </div>
            )}
          </div>

          {/* Local JSON backup / restore */}
          <div className="rounded-xl border bg-card p-3.5 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Telefon ichidagi zaxira nusxa (JSON)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Button onClick={handleExportJson} disabled={exporting} variant="outline" className="gap-2 h-10">
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-primary" />}
                Zaxirani saqlash
              </Button>
              <Button
                onClick={() => fileRef.current?.click()}
                disabled={restoring}
                variant="outline"
                className="gap-2 h-10"
              >
                {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 text-emerald-400" />}
                Fayldan tiklash
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleRestoreFile(file);
                  e.currentTarget.value = "";
                }}
              />
            </div>
          </div>

          {/* Independent Website & Cloud Sync */}
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5" /> Rasmiy Sayt bilan Sinxron
              </div>
              <a
                href="https://muzaffarzed.github.io/savdopro/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] font-mono text-sky-700 dark:text-sky-300 underline truncate"
              >
                muzaffarzed.github.io/savdopro/
              </a>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Ilova internet siz ham 100% mustaqil ishlaydi. Internet ulanganda bu tugma telefon va rasmiy veb-saytdagi barcha savdo, to'lov va qarzlarni birlashtiradi.
            </p>
            <Button
              type="button"
              onClick={() => void handleSyncWithWeb()}
              disabled={syncingWeb || !isOnline}
              className="w-full gap-2 bg-sky-500 hover:bg-sky-600 text-white"
            >
              {syncingWeb ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {syncingWeb ? "Birlashtirilmoqda..." : "Sayt va Telefon bazasini hozir sinxronlash"}
            </Button>

            {((stats?.importedSalesCount ?? 0) > 0 || stats?.lastImport) && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Oldin ko'chirilgan eski sotuvlarni tozalash ({stats?.importedSalesCount ?? 0} ta)
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={reverting}
                  onClick={() => setConfirmRevertOpen(true)}
                  className="w-full h-auto min-h-9 py-2 px-3 gap-2 whitespace-normal text-center leading-snug"
                >
                  {reverting ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <RotateCcw className="h-4 w-4 shrink-0" />}
                  <span>Eski importni o'chirish (O'z sotuvlarimni saqlash)</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <AlertDialog open={confirmRevertOpen} onOpenChange={setConfirmRevertOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Eski yuklanganlarni o'chirish</AlertDialogTitle>
          <AlertDialogDescription>
            Oldin ko'chirilgan barcha eski sotuvlar ({stats?.importedSalesCount ?? 0} ta), to'lovlar va ortiqcha mijozlar o'chiriladi. O'zingiz qilgan haqiqiy sotuvlar va mijoz qarzlari saqlanib qayta hisoblanadi. Davom etamizmi?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Bekor</AlertDialogCancel>
          <AlertDialogAction onClick={() => void handleRevertCloudImport()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
            Ha, tozalab tiklash
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
