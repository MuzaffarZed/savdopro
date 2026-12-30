import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Bot,
  Crown,
  RotateCcw,
  ScanBarcode,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Users,
  Wifi,
  Sun,
  Moon,
  Palette,
  Lock,
  ShieldCheck,
  DatabaseBackup,
  BookOpen,
  Trash2,
} from "lucide-react";
import { exportFullBackup } from "@/lib/local-db";
import { saveExportBlob, saveNativeAutoBackup } from "@/lib/native-bridge";
import { localDateISO } from "@/lib/format";
import {
  clearSafetyPin,
  getLastAutoBackupMeta,
  isSafetyPinEnabled,
  saveAutoBackupMeta,
  setSafetyPin,
  verifySafetyPin,
} from "@/lib/safety-pin";
import { WorkerHelpDialog } from "@/components/help/WorkerHelpDialog";
import { toast } from "sonner";
import {
  applyFeaturePreset,
  FEATURE_CATALOG,
  FEATURE_PRESETS,
  resetFeatureFlags,
  saveFeatureFlags,
  useFeatureFlags,
  type FeatureMetaItem,
  type FeaturePresetId,
  type SavdoProFeatureFlags,
} from "@/lib/feature-settings";
import {
  saveThemeConfig,
  useThemeConfig,
  type ThemeAccent,
  type ThemeMode,
} from "@/lib/theme";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/settings")({
  component: SettingsPage,
});

const GROUPS: Array<{
  id: FeatureMetaItem["group"];
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "pos",
    title: "Kassa (POS) funksiyalari",
    subtitle: "Tugmalar, skaner, printer va chek qulayliklari",
    icon: ScanBarcode,
  },
  {
    id: "customers",
    title: "Mijozlar va Nasiya nazorati",
    subtitle: "Xarita, va'da muddati, rasm, SMS va limit nazorati",
    icon: Users,
  },
  {
    id: "telegram_boss",
    title: "Telegram Bot va Boshliq nazorati",
    subtitle: "Mijoz buyurtmalari, kechki hisobot va inkasso",
    icon: Crown,
  },
  {
    id: "ux",
    title: "Ko'rinish va Qulaylik",
    subtitle: "Kassa ovozlari, ixcham dizayn va menyuni soddalashtirish",
    icon: Sliders,
  },
];

function SettingsPage() {
  const flags = useFeatureFlags();
  const themeCfg = useThemeConfig();
  const [search, setSearch] = useState("");
  const [pinEnabled, setPinEnabled] = useState<boolean>(() => isSafetyPinEnabled());
  const [pinInput, setPinInput] = useState("");
  const [currentPinInput, setCurrentPinInput] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupMeta, setBackupMeta] = useState(() => getLastAutoBackupMeta());

  const enabledCount = useMemo(
    () => FEATURE_CATALOG.filter((f) => flags[f.key]).length,
    [flags]
  );

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FEATURE_CATALOG;
    return FEATURE_CATALOG.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q)
    );
  }, [search]);

  const handleToggle = (key: keyof SavdoProFeatureFlags, next: boolean, title: string) => {
    saveFeatureFlags({ [key]: next });
    toast.success(`${title}: ${next ? "Yoqildi" : "O'chirildi"}`, { duration: 1200 });
  };

  const handlePreset = (id: FeaturePresetId) => {
    applyFeaturePreset(id);
    toast.success(`"${FEATURE_PRESETS[id].title}" rejimi qo'llandi!`);
  };

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Sozlamalar va Funksiyalar"
        description="Har bir funksiyani xohlagan paytingizda 1 bosishda yoqib yoki o'chirib qo'ying"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs border-primary/40 text-primary">
              {enabledCount} / {FEATURE_CATALOG.length} faol
            </Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                resetFeatureFlags();
                toast.success("Barcha standart sozlamalar tiklandi");
              }}
              className="gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Tiklash
            </Button>
          </div>
        }
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 max-w-5xl mx-auto space-y-5">
        {/* Ko'rinish va Tema (Kunduzgi Bozor / Tungi Grafit + Rang) */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-primary/12 border border-primary/25 flex items-center justify-center shrink-0">
                <Palette className="h-4 w-4 text-primary" />
              </div>
              <div>
                <div className="text-sm font-semibold">Tema va Ko'rinish (Savdo Terminal)</div>
                <div className="text-[11px] text-muted-foreground">
                  Ko'chada quyoshda "Kunduzgi", ombor/kechki smenada "Tungi" rejimdan foydalaning
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: "emerald", label: "Zumrad Savdo", dot: "bg-emerald-500" },
                  { id: "cobalt", label: "Kobalt Klassik", dot: "bg-blue-500" },
                ] as Array<{ id: ThemeAccent; label: string; dot: string }>
              ).map((ac) => (
                <button
                  key={ac.id}
                  type="button"
                  onClick={() => {
                    saveThemeConfig({ accent: ac.id });
                    toast.success(`Urg'u rangi: ${ac.label}`);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors active:scale-[0.97]",
                    themeCfg.accent === ac.id
                      ? "border-primary bg-primary/12 text-primary font-semibold"
                      : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span className={cn("h-2.5 w-2.5 rounded-full", ac.dot)} />
                  {ac.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  id: "light",
                  title: "Kunduzgi Bozor (Quyosh rejimi)",
                  desc: "Tiniq oq-qaymoq fon — quyosh nurida va mahsulot rasmlari bilan ko'chada aniq ko'rinadi",
                  icon: Sun,
                },
                {
                  id: "dark",
                  title: "Tungi Grafit (Kassa rejimi)",
                  desc: "Ko'zni charchatmaydigan toza grafit-qora fon va tez ishlovchi terminal kartalar",
                  icon: Moon,
                },
              ] as Array<{ id: ThemeMode; title: string; desc: string; icon: React.ComponentType<{ className?: string }> }>
            ).map((opt) => {
              const Icon = opt.icon;
              const active = themeCfg.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    saveThemeConfig({ mode: opt.id });
                    toast.success(opt.id === "light" ? "☀️ Kunduzgi tema yoqildi" : "🌙 Tungi tema yoqildi");
                  }}
                  className={cn(
                    "rounded-xl border p-3.5 text-left transition-colors active:scale-[0.98] flex items-start gap-3",
                    active
                      ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                      : "border-border bg-muted/25 hover:border-primary/40"
                  )}
                >
                  <div
                    className={cn(
                      "h-9 w-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5",
                      opt.id === "light"
                        ? "bg-amber-500/15 border-amber-500/30 text-amber-500"
                        : "bg-slate-500/15 border-slate-500/30 text-sky-400"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">{opt.title}</span>
                      {active && <Badge className="text-[10px]">Faol</Badge>}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground leading-snug">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Xavfsizlik PIN, Avto-Zaxira va 1 daqiqalik Qo'llanma */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-amber-500/12 border border-amber-500/25 flex items-center justify-center shrink-0">
                  <Lock className="h-4 w-4 text-amber-500" />
                </div>
                <div>
                  <div className="text-sm font-semibold">Boshliq Xavfsizlik PIN-kodi</div>
                  <div className="text-[11px] text-muted-foreground">
                    Mijoz, eski sotuv va to&apos;lovlarni o&apos;chirishdan himoya qiladi
                  </div>
                </div>
              </div>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] shrink-0",
                  pinEnabled ? "border-emerald-500/40 text-emerald-500 bg-emerald-500/10" : "text-muted-foreground"
                )}
              >
                {pinEnabled ? "Himoya faol" : "O'chiq"}
              </Badge>
            </div>

            {pinEnabled ? (
              <div className="space-y-2">
                <Input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={currentPinInput}
                  onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, ""))}
                  placeholder="Joriy PIN-kodni kiriting (o'chirish uchun)..."
                  className="h-9 text-xs font-mono"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full h-8 text-xs gap-1.5 border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                  onClick={() => {
                    if (!verifySafetyPin(currentPinInput)) {
                      toast.error("Joriy PIN-kod noto'g'ri");
                      return;
                    }
                    clearSafetyPin();
                    setPinEnabled(false);
                    setCurrentPinInput("");
                    toast.success("Xavfsizlik PIN-kodi o'chirildi");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> PIN-himoyani o&apos;chirish
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))}
                  placeholder="4–8 xonali yangi PIN (masalan: 1234)"
                  className="h-9 text-xs font-mono flex-1"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-9 text-xs gap-1 shrink-0"
                  onClick={() => {
                    try {
                      setSafetyPin(pinInput);
                      setPinEnabled(true);
                      setPinInput("");
                      toast.success("Boshliq PIN-kodi o'rnatildi!");
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Yoqish
                </Button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
                  <DatabaseBackup className="h-4 w-4 text-emerald-500" />
                </div>
                <div>
                  <div className="text-sm font-semibold">Avto-Zaxira Vault &amp; Qo&apos;llanma</div>
                  <div className="text-[11px] text-muted-foreground">
                    {backupMeta
                      ? `Oxirgi avto-nusxa: ${new Date(backupMeta.savedAt).toLocaleString("uz-UZ")} (${backupMeta.salesCount} sotuv)`
                      : "Download/SavdoPro_Backup papkasiga avtomatik yoziladi"}
                  </div>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={backingUp}
                className="h-9 text-xs gap-1.5"
                onClick={async () => {
                  setBackingUp(true);
                  try {
                    const bundle = await exportFullBackup();
                    const jsonText = JSON.stringify(bundle, null, 2);
                    const fileName = `SavdoPro_AutoBackup_${localDateISO(new Date())}.json`;
                    const nativeOk = saveNativeAutoBackup(fileName, jsonText);
                    if (!nativeOk) {
                      await saveExportBlob(
                        new Blob([jsonText], { type: "application/json;charset=utf-8" }),
                        fileName,
                        "application/json"
                      );
                    }
                    const meta = {
                      savedAt: new Date().toISOString(),
                      fileName,
                      salesCount: bundle.data?.sales?.length ?? 0,
                      customersCount: bundle.data?.customers?.length ?? 0,
                      nativeSaved: nativeOk,
                    };
                    saveAutoBackupMeta(meta, jsonText);
                    setBackupMeta(meta);
                    toast.success("To'liq xavfsizlik zaxirasi saqlandi!", {
                      description: nativeOk
                        ? `Download/SavdoPro_Backup/${fileName}`
                        : fileName,
                    });
                  } catch (e) {
                    toast.error((e as Error).message || "Zaxira saqlanmadi");
                  } finally {
                    setBackingUp(false);
                  }
                }}
              >
                <DatabaseBackup className="h-3.5 w-3.5 text-emerald-500" />
                {backingUp ? "Saqlanmoqda..." : "Hozir zaxiralash"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs gap-1.5 border-primary/40 text-primary"
                onClick={() => setHelpOpen(true)}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Xodim qo&apos;llanmasi
              </Button>
            </div>
          </div>
        </div>

        <WorkerHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />

        {/* Tezkor rejimlar (Presets) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" /> Tezkor Rejim Tanlash (1 bosishda)
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {(["minimal", "standard", "full"] as const).map((pid) => {
              const p = FEATURE_PRESETS[pid];
              const isMatch = FEATURE_CATALOG.every((item) => flags[item.key] === p.flags[item.key]);
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handlePreset(pid)}
                  className={cn(
                    "rounded-xl border p-3.5 text-left transition-all active:scale-[0.98]",
                    isMatch
                      ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                      : "border-border/70 bg-card hover:border-primary/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{p.title}</span>
                    {isMatch && <Badge className="text-[10px]">Faol</Badge>}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground leading-snug">{p.subtitle}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Qidiruv va Tezkor bog'lanishlar */}
        <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Funksiya qidirish (masalan: printer, xarita, ovoz, zakaz)..."
              className="pl-9 h-9 text-xs bg-card"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" className="h-8 text-xs gap-1" asChild>
              <Link to="/tarmoq">
                <Wifi className="h-3.5 w-3.5 text-sky-400" /> Tarmoq & Parol
              </Link>
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs gap-1" asChild>
              <Link to="/telegram-notifications">
                <Bot className="h-3.5 w-3.5 text-emerald-400" /> Telegram Bot
              </Link>
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs gap-1" asChild>
              <Link to="/boss">
                <Crown className="h-3.5 w-3.5 text-amber-400" /> Boshliq nazorati
              </Link>
            </Button>
          </div>
        </div>

        {/* Guruhlar bo'yicha yoqib-o'chirish */}
        <div className="space-y-4">
          {GROUPS.map((grp) => {
            const items = filteredCatalog.filter((f) => f.group === grp.id);
            if (items.length === 0) return null;
            const Icon = grp.icon;
            const groupEnabled = items.filter((f) => flags[f.key]).length;
            const allOn = groupEnabled === items.length;

            return (
              <div key={grp.id} className="rounded-xl border border-border/70 bg-card overflow-hidden shadow-sm">
                <div className="border-b bg-muted/30 px-4 py-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                      <Icon className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{grp.title}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{grp.subtitle}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                      {groupEnabled}/{items.length}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-[11px]"
                      onClick={() => {
                        const patch: Partial<SavdoProFeatureFlags> = {};
                        for (const it of items) patch[it.key] = !allOn;
                        saveFeatureFlags(patch);
                        toast.success(
                          `${grp.title}: ${!allOn ? "Hammasi yoqildi" : "Hammasi o'chirildi"}`,
                          { duration: 1200 }
                        );
                      }}
                    >
                      {allOn ? "Hammasini o'chirish" : "Hammasini yoqish"}
                    </Button>
                  </div>
                </div>

                <div className="divide-y divide-border/50">
                  {items.map((item) => {
                    const checked = flags[item.key];
                    return (
                      <label
                        key={item.key}
                        className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-muted/20 transition-colors"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs sm:text-sm font-medium text-foreground">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground leading-snug">
                            {item.description}
                          </div>
                        </div>
                        <Switch
                          checked={checked}
                          onCheckedChange={(v) => handleToggle(item.key, v, item.title)}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 text-center text-[10px] text-muted-foreground/50 font-mono">
          SavdoPro Sozlamalar Markazi · Dasturchi: MuzaffarZed
        </div>
      </div>
    </div>
  );
}
