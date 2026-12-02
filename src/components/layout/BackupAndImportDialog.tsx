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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  CloudDownload,
  Database,
  Download,
  Upload,
  Loader2,
  CheckCircle2,
  ShieldCheck,
  Wifi,
  WifiOff,
  RotateCcw,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  exportFullBackup,
  getLocalDBStats,
  restoreFullBackup,
  revertCloudImportKeepLocal,
  type SavdoProBackupBundle,
} from "@/lib/local-db";
import { importFromCloudToLocal } from "@/lib/cloud-import";
import { saveExportBlob } from "@/lib/native-bridge";
import { fmtDate, localDateISO } from "@/lib/format";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function BackupAndImportDialog({ open, onOpenChange }: Props) {
  const { cloudSession, signIn } = useAuth();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [importingCloud, setImportingCloud] = useState(false);
  const [importProgress, setImportProgress] = useState("");
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);

  const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

  const { data: stats, refetch } = useQuery({
    queryKey: ["local-db-stats"],
    queryFn: getLocalDBStats,
    enabled: open,
  });

  const handleCloudSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    const { error } = await signIn(email.trim(), password);
    setSigningIn(false);
    if (error) {
      toast.error("Saytga ulanib bo'lmadi", { description: error });
      return;
    }
    toast.success("Sayt hisobiga ulanildi! Endi bazani ko'chirishingiz mumkin.");
  };

  const handleImportFromCloud = async () => {
    setConfirmImportOpen(false);
    setImportingCloud(true);
    setImportProgress("Ulanmoqda...");
    try {
      const res = await importFromCloudToLocal((m) => setImportProgress(m));
      await qc.invalidateQueries();
      await refetch();
      toast.success("Saytdagi barcha ma'lumotlar telefonga ko'chirildi!", {
        description: `${res.customers} mijoz · ${res.products} mahsulot · ${res.sales} sotuv`,
      });
    } catch (err) {
      toast.error("Ko'chirishda xatolik", { description: (err as Error).message });
    } finally {
      setImportingCloud(false);
      setImportProgress("");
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

          {/* Optional Cloud Import (1-tap from old Supabase web) */}
          <div className="rounded-xl border bg-card p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Eski saytdan ma'lumot ko'chirish (ixtiyoriy)
              </div>
              {cloudSession && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Ulangan
                </span>
              )}
            </div>

            {((stats?.importedSalesCount ?? 0) > 0 || stats?.lastImport) && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Saytdan ko'chirilgan eski ma'lumotlarni tozalash ({stats?.importedSalesCount ?? 0} ta sayt sotuvi)
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Agar "Saytdan telefonga yuklab olish" bosilgandan keyin eski sotuvlar va mijozlar aralashib ketgan bo'lsa, faqat saytdan tushganlarni o'chirib, telefonda o'zingiz qilgan sotuvlar va qarzlarni toza qoldiradi.
                </p>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={reverting}
                  onClick={() => setConfirmRevertOpen(true)}
                  className="w-full h-auto min-h-9 py-2 px-3 gap-2 whitespace-normal text-center leading-snug"
                >
                  {reverting ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <RotateCcw className="h-4 w-4 shrink-0" />}
                  <span>Saytdan yuklanganlarni o'chirish (O'z sotuvlarimni saqlash)</span>
                </Button>
              </div>
            )}

            {cloudSession ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Hisob: <span className="font-mono text-foreground">{cloudSession.user.email}</span>. Saytdagi barcha mijoz, tovar, narx va qarzlarni 1 marta telefonga yuklab oling.
                </p>
                <Button
                  onClick={() => setConfirmImportOpen(true)}
                  disabled={importingCloud || !isOnline}
                  className="w-full gap-2"
                >
                  {importingCloud ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
                  {importingCloud ? importProgress || "Yuklanmoqda..." : "Saytdan telefonga yuklab olish"}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleCloudSignIn} className="space-y-2.5">
                <p className="text-xs text-muted-foreground">
                  Agar eski veb-saytdagi 343 ta mijoz va mahsulotlaringizni telefonga ko'chirmoqchi bo'lsangiz, bir marta kiring (ko'chirgach internet shart emas).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Email</Label>
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Parol</Label>
                    <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" required />
                  </div>
                </div>
                <Button type="submit" variant="secondary" disabled={signingIn || !isOnline} className="w-full">
                  {signingIn && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Sayt hisobiga kirish
                </Button>
              </form>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <AlertDialog open={confirmRevertOpen} onOpenChange={setConfirmRevertOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Saytdan yuklanganlarni o'chirish</AlertDialogTitle>
          <AlertDialogDescription>
            Saytdan ko'chirilgan barcha eski sotuvlar ({stats?.importedSalesCount ?? 0} ta), sayt to'lovlari va ortiqcha mijozlar o'chiriladi. Telefoningizda o'zingiz qilgan haqiqiy sotuvlar va mijoz qarzlari saqlanib qayta hisoblanadi. Davom etamizmi?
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

    <AlertDialog open={confirmImportOpen} onOpenChange={setConfirmImportOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Saytdan ma'lumot ko'chirish</AlertDialogTitle>
          <AlertDialogDescription>
            Diqqat! Eski saytdagi barcha sotuvlar, to'lovlar va mijozlar telefoningizdagi bazaga qo'shiladi. Agar telefonda allaqachon yangi sotuvlar qilgan bo'lsangiz, avval "Zaxirani saqlash" bosib oling. Davom etamizmi?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Bekor</AlertDialogCancel>
          <AlertDialogAction onClick={() => void handleImportFromCloud()}>
            Ha, yuklab olish
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
