import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import QRCode from "qrcode";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  Trash2,
  UploadCloud,
  UserCheck,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { fmtDate } from "@/lib/format";
import { isAndroidNativeApp } from "@/lib/native-bridge";
import {
  disableWebPinLock,
  enableWebPinLock,
  generateEasyChannelCode,
  getSavedWalkieChannels,
  getWebPinConfig,
  removeWalkieChannelPreset,
  saveWalkieChannelPreset,
  signOutWebsiteStore,
  type SavedWalkieChannel,
  type WebPinConfig,
} from "@/lib/web-lock";
import {
  countOtherWorkersLocalSales,
  getSyncNetworkConfig,
  purgeOtherWorkersLocalSales,
  saveSyncNetworkConfig,
  subscribeLocalDB,
  type SyncNetworkConfig,
} from "@/lib/local-db";
import {
  checkCloudNetworkStatus,
  consumeNetworkJoinUrlParams,
  getNetworkSyncState,
  hashStoreSecret,
  pullCatalogFromNetwork,
  pushLocalChangesToNetwork,
  refreshPendingStatus,
  subscribeNetworkSyncState,
  testNetworkServerConnection,
  verifyOrCreateCloudNetwork,
} from "@/lib/network-sync";
import {
  applyWebBrowserReload,
  checkForFastUpdateNow,
  getInstalledUpdateState,
} from "@/lib/ota-client";
import { cn } from "@/lib/utils";
import completeCloudSql from "../../../supabase/migrations/20261203030000_savdopro_complete_cloud_setup.sql?raw";

export const Route = createFileRoute("/_app/tarmoq")({
  component: TarmoqAndUpdatesPage,
});

const SUPABASE_SQL_SNIPPET = completeCloudSql;
const SUPABASE_SQL_EDITOR_URL = "https://supabase.com/dashboard/project/sfxmpcdoqhqewjxprjxb/sql/new";

export function TarmoqAndUpdatesPage() {
  const [cfg, setCfg] = useState<SyncNetworkConfig | null>(null);
  const [syncState, setSyncState] = useState(getNetworkSyncState);
  const [updateInfo, setUpdateInfo] = useState(getInstalledUpdateState);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [webNewVersion, setWebNewVersion] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [lanSuggestions, setLanSuggestions] = useState<string[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  // Walkie-Talkie ("Ratsiya Kanali") state
  const [savedChannels, setSavedChannels] = useState<SavedWalkieChannel[]>(() => getSavedWalkieChannels());
  const [channelPanel, setChannelPanel] = useState<"active" | "join" | "create">("active");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinPassInput, setJoinPassInput] = useState("");
  const [newChannelCode, setNewChannelCode] = useState(() => generateEasyChannelCode());
  const [newChannelTitle, setNewChannelTitle] = useState("");
  const [newChannelPass, setNewChannelPass] = useState("");
  const [showChangePass, setShowChangePass] = useState(false);
  const [changePassNew, setChangePassNew] = useState("");
  const [changePassOld, setChangePassOld] = useState("");
  const [storeBusy, setStoreBusy] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<{
    exists: boolean;
    hasPassword: boolean;
    code: string;
    title?: string;
  } | null>(null);

  // Mixed local sales cleanup counter
  const [otherSalesCount, setOtherSalesCount] = useState(0);
  const [cleaningMixed, setCleaningMixed] = useState(false);

  // Collapsible advanced settings (LAN server, Local quick PIN, SQL)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pinCfg, setPinCfg] = useState<WebPinConfig>(getWebPinConfig);
  const [newPinInput, setNewPinInput] = useState("");
  const [pinOnApk, setPinOnApk] = useState<boolean>(() => getWebPinConfig().applyOnNativeApk);

  const refreshCloudBadge = useCallback((code: string) => {
    const clean = code.trim().toLowerCase();
    if (clean.length < 3) {
      setCloudStatus(null);
      return;
    }
    void checkCloudNetworkStatus(clean).then((st) => {
      if (!st.error) setCloudStatus(st);
    });
  }, []);

  useEffect(() => {
    void consumeNetworkJoinUrlParams()
      .catch(() => false)
      .then(() => getSyncNetworkConfig())
      .then((loaded) => {
        setCfg(loaded);
        if (!loaded.enabled || !loaded.networkCode) {
          setChannelPanel("join");
        } else {
          setChannelPanel("active");
          setSavedChannels(
            saveWalkieChannelPreset({
              code: loaded.networkCode,
              workerName: loaded.workerName,
              workerRole: loaded.workerRole,
              passwordHash: loaded.channelPasswordHash ?? undefined,
            })
          );
        }
        return Promise.all([refreshPendingStatus(), countOtherWorkersLocalSales().then(setOtherSalesCount)]);
      });
    const unsubDb = subscribeLocalDB((store) => {
      if (store === "meta") {
        void getSyncNetworkConfig().then((latest) =>
          setCfg((prev) => (prev && (prev.serverUrl || !latest.serverUrl) ? prev : latest))
        );
      }
      if (store === "sales" || !store) {
        void countOtherWorkersLocalSales().then(setOtherSalesCount);
      }
    });
    const unsub = subscribeNetworkSyncState(() => setSyncState(getNetworkSyncState()));
    const onOta = () => setUpdateInfo(getInstalledUpdateState());
    window.addEventListener("savdopro:ota-ready", onOta);
    return () => {
      unsubDb();
      unsub();
      window.removeEventListener("savdopro:ota-ready", onOta);
    };
  }, []);

  useEffect(() => {
    if (!cfg || cfg.mode !== "supabase" || !cfg.networkCode) {
      setCloudStatus(null);
      return;
    }
    refreshCloudBadge(cfg.networkCode);
  }, [cfg?.mode, cfg?.networkCode, refreshCloudBadge]);

  useEffect(() => {
    if (!cfg || !cfg.networkCode) {
      setQrDataUrl("");
      return;
    }
    const srvParam = cfg.mode === "supabase" ? "supabase" : cfg.serverUrl || lanSuggestions[0] || "";
    if (!srvParam) {
      setQrDataUrl("");
      return;
    }
    const shareLink =
      cfg.mode === "supabase"
        ? `https://muzaffarzed.github.io/savdopro/?store=${encodeURIComponent(cfg.networkCode)}`
        : `${cfg.serverUrl}/?joinServer=${encodeURIComponent(srvParam)}&joinCode=${encodeURIComponent(cfg.networkCode)}`;
    void QRCode.toDataURL(shareLink, { width: 220, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(""));
  }, [cfg, lanSuggestions]);

  if (!cfg) return null;

  const saveCfg = async (patch: Partial<SyncNetworkConfig>, message?: string) => {
    const next = await saveSyncNetworkConfig(patch);
    setCfg(next);
    await refreshPendingStatus();
    if (message) toast.success(message);
    return next;
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkForFastUpdateNow();
      setUpdateInfo(getInstalledUpdateState());
      if (res.hasUpdate && res.remoteVersion) {
        setWebNewVersion(res.remoteVersion);
      }
      toast.info(res.message);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const saved = await saveSyncNetworkConfig(cfg);
      setCfg(saved);
      const res = await testNetworkServerConnection(saved);
      if (res.lanUrls?.length) setLanSuggestions(res.lanUrls);
      if (res.ok) toast.success(res.message);
      else toast.error("Ulanishda muammo", { description: res.message });
    } catch (e) {
      toast.error("Serverga ulanib bo'lmadi", { description: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const handlePush = async (forceAll = false) => {
    setPushing(true);
    try {
      const saved = await saveSyncNetworkConfig({ ...cfg, enabled: true });
      setCfg(saved);
      const res = await pushLocalChangesToNetwork({ forceAll });
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } finally {
      setPushing(false);
    }
  };

  const handlePull = async () => {
    setPulling(true);
    try {
      const saved = await saveSyncNetworkConfig({ ...cfg, enabled: true });
      setCfg(saved);
      const res = await pullCatalogFromNetwork();
      toast.success("Katalog yangilandi!", {
        description: `${res.productsMerged} ta mahsulot, ${res.customersMerged} ta mijoz`,
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPulling(false);
    }
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(`${label} nusxalandi`);
    } catch {
      toast.info(txt);
    }
  };

  // Switch instantly between Walkie-Talkie channels (0 = Offline, or saved presets)
  const handleSelectChannelPreset = async (channel: SavedWalkieChannel | "offline") => {
    if (channel === "offline") {
      await saveCfg({ enabled: false }, "0-Kanal (Oflayn): Hech kimga ulanmaydi");
      setChannelPanel("join");
      return;
    }
    const cleanCode = channel.code.trim().toLowerCase();
    const st = await checkCloudNetworkStatus(cleanCode);
    if (!st.error && st.exists && st.hasPassword) {
      // Check if we already have the valid hash stored for this preset
      if (channel.passwordHash) {
        const next = await saveCfg({
          enabled: true,
          mode: "supabase",
          networkCode: cleanCode,
          channelPasswordHash: channel.passwordHash,
          workerName: channel.workerName || cfg.workerName,
          workerRole: channel.workerRole || cfg.workerRole,
        });
        setChannelPanel("active");
        setSavedChannels(saveWalkieChannelPreset({ code: cleanCode, title: st.title, workerName: next.workerName, workerRole: next.workerRole, passwordHash: channel.passwordHash }));
        toast.success(`📻 "${cleanCode}" kanaliga o'tildi!`);
        void pullCatalogFromNetwork().catch(() => null);
        return;
      }
      // Locked channel & no saved password -> open join form pre-filled to ask password
      setJoinCodeInput(cleanCode);
      setJoinPassInput("");
      setChannelPanel("join");
      toast.info(`"${cleanCode}" parol bilan himoyalangan — parolni kiriting`);
      return;
    }

    const next = await saveCfg({
      enabled: true,
      mode: "supabase",
      networkCode: cleanCode,
      channelPasswordHash: channel.passwordHash ?? null,
    });
    setChannelPanel("active");
    setSavedChannels(saveWalkieChannelPreset({ code: cleanCode, workerName: next.workerName, workerRole: next.workerRole }));
    toast.success(`📻 "${cleanCode}" kanaliga ulandi!`);
    void pushLocalChangesToNetwork({ silent: true }).then(() => pullCatalogFromNetwork().catch(() => null));
  };

  const handleJoinChannel = async () => {
    const code = joinCodeInput.trim().toLowerCase().replace(/\s+/g, "-");
    const pass = joinPassInput.trim();
    if (code.length < 3) {
      toast.error("Kanal kodi kamida 3 ta belgidan iborat bo'lsin");
      return;
    }
    if (pass.length < 4) {
      toast.error("Parol kamida 4 ta belgidan iborat bo'lsin");
      return;
    }
    setStoreBusy(true);
    try {
      const check = await verifyOrCreateCloudNetwork({ networkCode: code, password: pass, mode: "verify" });
      if (check.error) {
        if (check.error.includes("Could not find the function")) {
          toast.error("Supabase SQL hali o'rnatilmagan!", {
            description: "Pastdagi Qo'shimcha sozlamalardan SQL kodini nusxalab Supabase da Run bosing.",
          });
        } else {
          toast.error(check.error);
        }
        return;
      }
      if (!check.exists) {
        toast.error(`"${code}" kanali topilmadi`, {
          description: "Yangi ochish uchun «+ Yangi Kanal» tugmasini bosing.",
        });
        return;
      }
      if (check.hasPassword === false) {
        const setRes = await verifyOrCreateCloudNetwork({
          networkCode: code,
          password: pass,
          mode: "set_password",
          ownerName: cfg.workerName,
        });
        if (!setRes.ok) {
          toast.error(setRes.error || "Parol o'rnatib bo'lmadi");
          return;
        }
      } else if (!check.ok) {
        toast.error("Kanal paroli noto'g'ri!");
        return;
      }

      const secretHash = await hashStoreSecret(pass);
      const finalCode = check.code || code;
      const next = await saveCfg({
        enabled: true,
        mode: "supabase",
        networkCode: finalCode,
        channelPasswordHash: secretHash,
      });
      setSavedChannels(
        saveWalkieChannelPreset({
          code: finalCode,
          title: check.title || finalCode,
          workerName: next.workerName,
          workerRole: next.workerRole,
          passwordHash: secretHash,
        })
      );
      setCloudStatus({ exists: true, hasPassword: true, code: finalCode, title: check.title });
      setJoinPassInput("");
      setChannelPanel("active");
      toast.success(`📻 "${finalCode}" kanaliga ulandi!`);
      await pushLocalChangesToNetwork({ forceAll: true, silent: true }).catch(() => null);
      await pullCatalogFromNetwork().catch(() => null);
    } finally {
      setStoreBusy(false);
    }
  };

  const handleCreateChannel = async () => {
    const code = newChannelCode.trim().toLowerCase().replace(/\s+/g, "-");
    const pass = newChannelPass.trim();
    if (code.length < 3) {
      toast.error("Kanal kodi kamida 3 ta belgidan iborat bo'lsin");
      return;
    }
    if (pass.length < 4) {
      toast.error("Parol kamida 4 ta belgidan iborat bo'lsin");
      return;
    }
    setStoreBusy(true);
    try {
      const res = await verifyOrCreateCloudNetwork({
        networkCode: code,
        password: pass,
        mode: "create",
        title: newChannelTitle.trim() || `${cfg.workerName} kanali`,
        ownerName: cfg.workerName,
      });
      if (!res.ok) {
        toast.error(res.error || "Kanal yaratib bo'lmadi");
        return;
      }
      const secretHash = await hashStoreSecret(pass);
      const finalCode = res.code || code;
      await saveCfg({
        enabled: true,
        mode: "supabase",
        networkCode: finalCode,
        channelPasswordHash: secretHash,
        workerRole: "boss",
      });
      setSavedChannels(
        saveWalkieChannelPreset({
          code: finalCode,
          title: res.title || finalCode,
          workerName: cfg.workerName,
          workerRole: "boss",
          passwordHash: secretHash,
        })
      );
      setCloudStatus({ exists: true, hasPassword: true, code: finalCode, title: res.title });
      setNewChannelPass("");
      setNewChannelTitle("");
      setNewChannelCode(generateEasyChannelCode());
      setChannelPanel("active");
      toast.success(`📻 Yangi "${finalCode}" kanali ochildi va himoyalandi!`);
      const pushRes = await pushLocalChangesToNetwork({ forceAll: true, silent: true });
      if (pushRes.ok) {
        toast.success("Barcha mahsulot va sotuvlar yangi kanalga yuklandi!");
      }
    } finally {
      setStoreBusy(false);
    }
  };

  const handleUpdateActiveChannelPassword = async () => {
    const code = cfg.networkCode.trim().toLowerCase();
    const pass = changePassNew.trim();
    if (!code || pass.length < 4) {
      toast.error("Kamida 4 ta belgili parol kiriting");
      return;
    }
    setStoreBusy(true);
    try {
      const mode = cloudStatus?.exists === false ? "create" : "set_password";
      const res = await verifyOrCreateCloudNetwork({
        networkCode: code,
        password: pass,
        mode,
        ownerName: cfg.workerName,
        oldPassword: changePassOld,
      });
      if (!res.ok) {
        toast.error(res.error || "Parolni saqlab bo'lmadi");
        return;
      }
      const secretHash = await hashStoreSecret(pass);
      await saveCfg({
        enabled: true,
        mode: "supabase",
        networkCode: code,
        channelPasswordHash: secretHash,
      });
      setSavedChannels(
        saveWalkieChannelPreset({
          code,
          workerName: cfg.workerName,
          workerRole: cfg.workerRole,
          passwordHash: secretHash,
        })
      );
      setCloudStatus({ exists: true, hasPassword: true, code, title: res.title });
      setChangePassNew("");
      setChangePassOld("");
      setShowChangePass(false);
      toast.success(`🔒 "${code}" kanali parol bilan qulflandi!`);
    } finally {
      setStoreBusy(false);
    }
  };

  const shareWebsiteLink = cfg.networkCode
    ? `https://muzaffarzed.github.io/savdopro/?store=${encodeURIComponent(cfg.networkCode)}`
    : "";

  const isGenericName =
    !cfg.workerName.trim() ||
    cfg.workerName.trim().toLowerCase() === "foydalanuvchi" ||
    cfg.workerName.trim().startsWith("Sotuvchi-");

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Ratsiya Kanali & Yangilanish"
        description="1 bosishda kanal tanlash, oson parol va aralashmasdan ishlash"
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 space-y-4 max-w-5xl mx-auto">
        {/* TOP COMPACT BAR: HOT OTA + APK UPDATE */}
        <div className="rounded-xl border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold flex items-center gap-2">
                SavdoPro Yangilanish
                <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30 font-mono text-[11px]">
                  v{updateInfo.versionName} · #{updateInfo.versionCode}
                </Badge>
              </div>
              <div className="text-[11px] text-muted-foreground">
                OTA modul: <span className="font-mono">{updateInfo.otaVersion}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(updateInfo.pendingOtaVersion || webNewVersion) && (
              <Button size="sm" onClick={() => void applyWebBrowserReload(webNewVersion || undefined)}>
                Hoziroq qo'llash ({updateInfo.pendingOtaVersion || webNewVersion})
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleCheckUpdate} disabled={checkingUpdate} className="gap-1.5">
              {checkingUpdate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Yangilanishni tekshirish
            </Button>
            <a
              href="https://muzaffarzed.github.io/savdopro/SavdoPro.apk"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-medium hover:bg-emerald-500/20"
            >
              <Download className="h-3.5 w-3.5" /> APK yuklash
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* STEP 1: MY CALLSIGN / WORKER IDENTITY */}
          <div className="lg:col-span-5 rounded-xl border bg-card p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-emerald-400" />
                  1. Mening Chaqiruvim (Ismim)
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  2 kishining savdosi aralashmasligi uchun har bir telefon egasi o'z ismini yozishi kerak
                </p>
              </div>
              <Badge variant="outline" className="shrink-0">
                {cfg.workerRole === "boss" ? "Boshliq" : "Ishchi"}
              </Badge>
            </div>

            {isGenericName && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                Iltimos, o'z ismingizni yozing (masalan: Sarvar, Dilshod yoki Muzaffar) — aks holda hisobotda kimniki ekani bilinmay qoladi.
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Ismingiz *</Label>
                <Input
                  value={cfg.workerName}
                  onChange={(e) => setCfg({ ...cfg, workerName: e.target.value })}
                  placeholder="Masalan: Sarvar aka"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Bo'lim / Mashina (ixtiyoriy)</Label>
                <Input
                  value={cfg.branchLabel}
                  onChange={(e) => setCfg({ ...cfg, branchLabel: e.target.value })}
                  placeholder="Masalan: 1-Mashina"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={cfg.workerRole === "worker" ? "default" : "outline"}
                  onClick={() => setCfg({ ...cfg, workerRole: "worker" })}
                  className="text-xs"
                >
                  Ishchi (O'z savdosi)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={cfg.workerRole === "boss" ? "default" : "outline"}
                  onClick={() => setCfg({ ...cfg, workerRole: "boss" })}
                  className="text-xs"
                >
                  Boshliq (Hammasi)
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {cfg.workerRole === "worker"
                  ? "Ishchi rejimida telefoningizga faqat tovar/mijozlar tushadi, boshqa xodimlar sotuvlari aralashmaydi."
                  : "Boshliq rejimida Boshliq nazorat panelida hamma xodimlar sotuvini alohida ko'rasiz."}
              </p>
            </div>

            <Button
              className="w-full"
              size="sm"
              onClick={() =>
                void saveCfg(
                  {
                    workerName: cfg.workerName,
                    workerRole: cfg.workerRole,
                    branchLabel: cfg.branchLabel,
                  },
                  "Ismingiz va rolingiz saqlandi!"
                )
              }
            >
              Chaqiruvni Saqlash
            </Button>

            {otherSalesCount > 0 && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 space-y-2">
                <div className="text-xs font-medium text-rose-200">
                  Bu telefonda boshqa xodimdan kelib qolgan <strong>{otherSalesCount} ta</strong> chek bor!
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={cleaningMixed}
                  className="w-full text-xs"
                  onClick={() => {
                    setCleaningMixed(true);
                    void purgeOtherWorkersLocalSales()
                      .then((r) => {
                        setOtherSalesCount(0);
                        toast.success(`Tozalandi: ${r.salesRemoved} ta chek va ${r.paymentsRemoved} ta to'lov bu telefondan ajratildi.`);
                      })
                      .finally(() => setCleaningMixed(false));
                  }}
                >
                  {cleaningMixed ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 mr-1" />}
                  Boshqa xodim cheklarini bu telefondan tozalash
                </Button>
              </div>
            )}

            <div className="text-[11px] text-muted-foreground font-mono">
              Qurilma ID: #{cfg.workerId.slice(-4)} ({cfg.workerId})
            </div>
          </div>

          {/* STEP 2: WALKIE-TALKIE CHANNELS ("RATSIYA KANALI") */}
          <div className="lg:col-span-7 rounded-xl border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Radio className="h-4 w-4 text-sky-400" />
                  2. Ratsiya Kanali (1 Bosishda Tanlash & Parol)
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Xuddi ratsiya kabi bitta parollangan kanalni tanlang — faqat shu kanaldagi jamoa ulanadi
                </p>
              </div>
              <Badge
                variant="outline"
                className={
                  cfg.enabled && cfg.networkCode
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-zinc-600 text-muted-foreground"
                }
              >
                {cfg.enabled && cfg.networkCode ? `EFIRDA: ${cfg.networkCode}` : "0-KANAL (OFLAYN)"}
              </Badge>
            </div>

            {/* WALKIE-TALKIE CHANNEL PRESET CHIPS */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSelectChannelPreset("offline")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                  !cfg.enabled
                    ? "border-sky-500 bg-sky-500/15 text-sky-300"
                    : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                )}
              >
                <WifiOff className="h-3.5 w-3.5" /> 0: Oflayn (Faqat men)
              </button>

              {savedChannels.map((ch) => {
                const active = cfg.enabled && cfg.networkCode === ch.code;
                return (
                  <div
                    key={ch.code}
                    className={cn(
                      "inline-flex items-center rounded-lg border text-xs font-mono transition-colors",
                      active
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                        : "border-border bg-muted/30 text-foreground hover:bg-accent"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectChannelPreset(ch)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>{ch.code}</span>
                      {ch.passwordHash && <Lock className="h-3 w-3 opacity-80" />}
                    </button>
                    {!active && (
                      <button
                        type="button"
                        aria-label={`${ch.code} kanalini o'chirish`}
                        onClick={() => setSavedChannels(removeWalkieChannelPreset(ch.code))}
                        className="pr-2 pl-0.5 py-1.5 text-muted-foreground hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setChannelPanel("join")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                  channelPanel === "join"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-dashed border-border text-muted-foreground hover:text-foreground"
                )}
              >
                <KeyRound className="h-3.5 w-3.5" /> Kod bilan kirish
              </button>

              <button
                type="button"
                onClick={() => {
                  setNewChannelCode(generateEasyChannelCode());
                  setChannelPanel("create");
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                  channelPanel === "create"
                    ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                    : "border-dashed border-border text-emerald-400 hover:bg-emerald-500/10"
                )}
              >
                <Plus className="h-3.5 w-3.5" /> Yangi Kanal
              </button>
            </div>

            {/* PANEL MODE A: JOIN EXISTING CHANNEL */}
            {channelPanel === "join" && (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 space-y-3">
                <div className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5" /> Mavjud Ratsiya Kanaliga Kirish
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Kanal kodi *</Label>
                    <Input
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                      placeholder="Masalan: savdopro-2026"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Kanal paroli * (4+ belgi)</Label>
                    <Input
                      type="password"
                      value={joinPassInput}
                      onChange={(e) => setJoinPassInput(e.target.value)}
                      placeholder="Parolni kiriting"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setJoinCodeInput("savdopro-2026")}
                    className="text-[11px] font-mono text-sky-300 hover:underline"
                  >
                    Asosiy kod: savdopro-2026
                  </button>
                  <div className="flex items-center gap-2">
                    {cfg.enabled && cfg.networkCode && (
                      <Button size="sm" variant="ghost" onClick={() => setChannelPanel("active")} className="text-xs">
                        Orqaga
                      </Button>
                    )}
                    <Button size="sm" disabled={storeBusy} onClick={() => void handleJoinChannel()} className="gap-1.5">
                      {storeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radio className="h-3.5 w-3.5" />}
                      Ratsiyaga Ulanish
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* PANEL MODE B: CREATE BRAND NEW PRIVATE CHANNEL */}
            {channelPanel === "create" && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Plus className="h-3.5 w-3.5" /> Yangi Shaxsiy Kanal Ochish (0 dan himoyalangan)
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewChannelCode(generateEasyChannelCode())}
                    className="text-[11px] text-emerald-300 hover:underline"
                  >
                    Boshqa kod berish
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Kanal kodi *</Label>
                    <Input
                      value={newChannelCode}
                      onChange={(e) => setNewChannelCode(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Do'kon nomi (ixtiyoriy)</Label>
                    <Input
                      value={newChannelTitle}
                      onChange={(e) => setNewChannelTitle(e.target.value)}
                      placeholder="Baraka Savdo"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Oddiy Parol * (4+ belgi)</Label>
                    <Input
                      type="password"
                      value={newChannelPass}
                      onChange={(e) => setNewChannelPass(e.target.value)}
                      placeholder="Masalan: 4455"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  {cfg.enabled && cfg.networkCode && (
                    <Button size="sm" variant="ghost" onClick={() => setChannelPanel("active")} className="text-xs">
                      Orqaga
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={storeBusy}
                    onClick={() => void handleCreateChannel()}
                    className="gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    {storeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />}
                    Kanalni Ochish va Yoqish
                  </Button>
                </div>
              </div>
            )}

            {/* PANEL MODE C: ACTIVE CHANNEL CONTROLS & EASY PASSWORD */}
            {channelPanel === "active" && cfg.enabled && cfg.networkCode && (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2.5 w-2.5 rounded-full",
                        syncState.status === "synced"
                          ? "bg-emerald-400"
                          : syncState.status === "syncing"
                            ? "bg-sky-400 animate-pulse"
                            : syncState.status === "error"
                              ? "bg-rose-400"
                              : "bg-zinc-500"
                      )}
                    />
                    <span className="text-sm font-bold font-mono">{cfg.networkCode}</span>
                    {cloudStatus && (
                      <Badge
                        variant="outline"
                        className={
                          cloudStatus.hasPassword
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-[10px]"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-300 text-[10px]"
                        }
                      >
                        {cloudStatus.hasPassword ? "🔒 Parol bilan himoyalangan" : "⚠️ Parolsiz (Parol qo'ying!)"}
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    Navbat: <strong className="text-foreground">{syncState.pendingCount} ta</strong> ·{" "}
                    {cfg.lastPushAt ? fmtDate(cfg.lastPushAt) : "Hali yuborilmagan"}
                  </div>
                </div>

                {/* SYNC ACTIONS */}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={handleTest} disabled={testing} className="gap-1.5">
                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Tekshirish
                  </Button>
                  <Button size="sm" onClick={() => void handlePush(false)} disabled={pushing} className="gap-1.5">
                    {pushing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                    Hozir yuborish
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handlePull} disabled={pulling} className="gap-1.5">
                    {pulling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                    Katalogni tortish
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handlePush(true)}>
                    Hammasini yuklash
                  </Button>
                </div>

                {/* SIMPLE PASSWORD SET / CHANGE */}
                <div className="pt-2 border-t border-emerald-500/15 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={cloudStatus && !cloudStatus.hasPassword ? "default" : "outline"}
                      onClick={() => setShowChangePass((v) => !v)}
                      className="gap-1.5 text-xs"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      {cloudStatus?.hasPassword ? "Kanal parolini o'zgartirish" : "Kanalga Parol Qo'yish (Tavsiya!)"}
                    </Button>
                    {shareWebsiteLink && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5 text-xs border-sky-500/30 text-sky-300 hover:bg-sky-500/10"
                        onClick={() => void copyText(shareWebsiteLink, "Saytga kirish havolasi")}
                      >
                        <Globe className="h-3.5 w-3.5" /> Sayt kirish havolasi
                      </Button>
                    )}
                  </div>

                  {(showChangePass || (cloudStatus && !cloudStatus.hasPassword)) && (
                    <div className="rounded-lg border bg-card/80 p-3 space-y-2">
                      <div className="text-[11px] text-muted-foreground">
                        {cloudStatus?.hasPassword
                          ? "Yangi kanal parolini kiriting (eski parol talab qilinadi):"
                          : `Hozircha "${cfg.networkCode}" kanali ochiq! Begonalar kirmasligi uchun 4+ belgili oddiy parol qo'ying (APK va Saytda shu bir xil parol ishlaydi):`}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input
                          type="password"
                          value={changePassNew}
                          onChange={(e) => setChangePassNew(e.target.value)}
                          placeholder="Yangi oddiy parol * (masalan: 4455)"
                          className={cn("h-8 text-xs", !cloudStatus?.hasPassword && "sm:col-span-2")}
                        />
                        {cloudStatus?.hasPassword && (
                          <Input
                            type="password"
                            value={changePassOld}
                            onChange={(e) => setChangePassOld(e.target.value)}
                            placeholder="Eski parol *"
                            className="h-8 text-xs"
                          />
                        )}
                      </div>
                      <Button size="sm" disabled={storeBusy} onClick={() => void handleUpdateActiveChannelPassword()}>
                        {storeBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Lock className="h-3.5 w-3.5 mr-1" />}
                        Parolni Saqlash
                      </Button>
                    </div>
                  )}
                </div>

                {/* QR SHARE */}
                {qrDataUrl && (
                  <div className="flex flex-col sm:flex-row items-center gap-3 rounded-lg border bg-background/50 p-3">
                    <img src={qrDataUrl} alt="Kanal QR kodi" className="h-24 w-24 rounded-md bg-white p-1 shrink-0" />
                    <div className="space-y-1.5 text-xs">
                      <div className="font-semibold flex items-center gap-1.5">
                        <QrCode className="h-3.5 w-3.5 text-amber-400" /> Boshqa telefon yoki kompyuterni ulash
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Kanal kodi: <code className="font-mono text-foreground font-semibold">{cfg.networkCode}</code> — Saytda yoki APK da shu kanal kodi + parolni kiritsalar ulanadi.
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => void copyText(cfg.networkCode, "Kanal kodi")}
                      >
                        <Copy className="h-3 w-3" /> Kanal kodini nusxalash
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* LAST ERROR DISPLAY (INCLUDING MISSING SQL / WRONG PASSWORD) */}
            {cfg.lastSyncError && (
              <div className="text-xs text-rose-300 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 space-y-2">
                <div>Oxirgi xatolik: {cfg.lastSyncError}</div>
                {(cfg.lastSyncError.includes("parol") || cfg.lastSyncError.includes("Parol")) && (
                  <div className="text-[11px] text-amber-200">
                    Yuqoridan «Kod bilan kirish» orqali kanal parolini qayta kiriting.
                  </div>
                )}
                {(cfg.lastSyncError.includes("Could not find the function") ||
                  cfg.lastSyncError.includes("schema cache") ||
                  cfg.lastSyncError.includes("sp_sync_")) && (
                  <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-200 space-y-2">
                    <div className="font-semibold">Supabase SQL skriptini 1 marta ishga tushirish kerak!</div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] border-amber-400/40 text-amber-200"
                        onClick={() => void copyText(SUPABASE_SQL_SNIPPET, "To'liq SQL kodi")}
                      >
                        <Copy className="h-3 w-3 mr-1" /> SQL kodini nusxalash
                      </Button>
                      <a
                        href={SUPABASE_SQL_EDITOR_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-amber-500 text-slate-950 font-semibold text-[11px]"
                      >
                        SQL Editor ochish
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* COLLAPSIBLE ADVANCED SETTINGS (LAN URL SERVER, LOCAL DEVICE QUICK PIN, SQL) */}
        <div className="rounded-xl border bg-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/20 transition-colors"
          >
            <span className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" />
              Qo'shimcha sozlamalar (Lokal qurilma PIN-kodi, Kompyuter/LAN Server, SQL Editor)
            </span>
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showAdvanced && (
            <div className="p-5 pt-2 border-t grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Server / Cloud Switch */}
              <div className="rounded-lg border p-4 space-y-3">
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Server className="h-4 w-4 text-primary" /> Server turi (Bulut vs Kompyuter LAN)
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={cfg.mode === "supabase" ? "default" : "outline"}
                    className="flex-1 gap-1.5 text-xs"
                    onClick={() => void saveCfg({ mode: "supabase" }, "Supabase 24/7 bulut tanlandi")}
                  >
                    <Cloud className="h-3.5 w-3.5" /> Supabase Bulut
                  </Button>
                  <Button
                    size="sm"
                    variant={cfg.mode === "server" ? "default" : "outline"}
                    className="flex-1 gap-1.5 text-xs"
                    onClick={() => void saveCfg({ mode: "server" }, "Lokal Kompyuter server tanlandi")}
                  >
                    <Server className="h-3.5 w-3.5" /> Kompyuter / URL
                  </Button>
                </div>
                {cfg.mode === "server" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Server manzili (URL)</Label>
                    <Input
                      value={cfg.serverUrl}
                      onChange={(e) => setCfg({ ...cfg, serverUrl: e.target.value })}
                      placeholder="http://192.168.1.50:8787"
                      className="text-xs"
                    />
                  </div>
                )}
                <div className="flex items-center justify-between pt-1">
                  <Label htmlFor="auto-sync" className="text-xs">Internet chiqqanda avto-yuborish</Label>
                  <Switch
                    id="auto-sync"
                    checked={cfg.autoSync}
                    onCheckedChange={(v) => void saveCfg({ autoSync: v }, "Avto-sinxronlash yangilandi")}
                  />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(SUPABASE_SQL_SNIPPET, "To'liq SQL kodi")}
                    className="text-xs gap-1"
                  >
                    <Copy className="h-3 w-3" /> SQL kodini nusxalash
                  </Button>
                  <a
                    href={SUPABASE_SQL_EDITOR_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-400 text-xs font-medium"
                  >
                    Supabase SQL Editor
                  </a>
                </div>
              </div>

              {/* Local Device Quick PIN */}
              <div className="rounded-lg border p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold flex items-center gap-1.5 text-sky-400">
                    <Lock className="h-4 w-4" /> Tez Ekran PIN-kodi (Faqat shu qurilma)
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {pinCfg.enabled ? "Yoqilgan" : "O'chiq"}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Saytga kirish paroli yuqoridagi «Ratsiya Kanali» da qo'yiladi. Bu esa faqat shu qurilmaga tezkor ekran qulfi qo'yadi.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                  <Input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="4–6 raqam (masalan: 2026)"
                    value={newPinInput}
                    onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="font-mono h-8 text-xs"
                  />
                  <div className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-[11px]">
                    <span>APK da ham so'rasinmi?</span>
                    <Switch checked={pinOnApk} onCheckedChange={setPinOnApk} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() => {
                      void enableWebPinLock(newPinInput, pinOnApk)
                        .then(() => {
                          setPinCfg(getWebPinConfig());
                          setNewPinInput("");
                          toast.success("Tez PIN-kod saqlandi!");
                        })
                        .catch((e) => toast.error((e as Error).message));
                    }}
                  >
                    <Lock className="h-3 w-3" /> PIN saqlash
                  </Button>
                  {pinCfg.enabled && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs text-rose-400 border-rose-500/40"
                      onClick={() => {
                        disableWebPinLock();
                        setPinCfg(getWebPinConfig());
                        toast.success("PIN o'chirildi");
                      }}
                    >
                      O'chirish
                    </Button>
                  )}
                  {!isAndroidNativeApp() && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs gap-1"
                      onClick={() => {
                        signOutWebsiteStore();
                        toast.info("Sayt hisobidan chiqildi");
                      }}
                    >
                      <LogOut className="h-3 w-3" /> Saytdan chiqish
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
