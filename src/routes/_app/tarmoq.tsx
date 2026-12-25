import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Crown,
  Download,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Server,
  Share2,
  Shield,
  Sparkles,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
} from "lucide-react";
import { ConnectionVisualGuide } from "@/components/tarmoq/ConnectionVisualGuide";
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
  buildWalkieInviteUrl,
  disableWebPinLock,
  enableWebPinLock,
  generateEasyChannelCode,
  getSavedWalkieChannels,
  getWebPinConfig,
  parseWalkieInviteInput,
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
  fetchNetworkOverview,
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

export const Route = createFileRoute("/_app/tarmoq")({
  component: TarmoqAndUpdatesPage,
});

const SUPABASE_SQL_EDITOR_URL = "https://supabase.com/dashboard/project/sfxmpcdoqhqewjxprjxb/sql/new";

function TarmoqAndUpdatesPage() {
  const [cfg, setCfg] = useState<SyncNetworkConfig | null>(null);
  const [syncState, setSyncState] = useState(getNetworkSyncState);
  const [updateInfo, setUpdateInfo] = useState(getInstalledUpdateState);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [webNewVersion, setWebNewVersion] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lanSuggestions, setLanSuggestions] = useState<string[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  // Simplified 2-screen Walkie-Talkie ("Oddiy Odam Uchun 1-Bosishda") state
  const [savedChannels, setSavedChannels] = useState<SavedWalkieChannel[]>(() => getSavedWalkieChannels());
  const [modeView, setModeView] = useState<"connected" | "setup">("setup");

  // Worker quick join inputs (combines Name + Code + Password in 1 tap!)
  const [joinName, setJoinName] = useState("");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinPassInput, setJoinPassInput] = useState("");
  const [joinAsRole, setJoinAsRole] = useState<"worker" | "boss">("worker");

  // Boss quick create inputs (combines Name + 4-digit auto code + Password in 1 tap!)
  const [bossName, setBossName] = useState("");
  const [newChannelCode, setNewChannelCode] = useState(() => generateEasyChannelCode());
  const [newChannelPass, setNewChannelPass] = useState("");

  // Session-only invite password memory so Boss can share 1-tap Telegram invite right after setup
  const [sessionInvitePass, setSessionInvitePass] = useState("");
  const [showChannelPin, setShowChannelPin] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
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

  const [otherSalesCount, setOtherSalesCount] = useState(0);
  const [cleaningMixed, setCleaningMixed] = useState(false);

  // Collapsible technical / advanced controls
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
        const cleanLoadedName =
          loaded.workerName &&
          loaded.workerName !== "Foydalanuvchi" &&
          !loaded.workerName.startsWith("Sotuvchi-")
            ? loaded.workerName
            : "";
        if (cleanLoadedName) {
          setJoinName(cleanLoadedName);
          setBossName(cleanLoadedName);
        }

        // Also check #ulash= or ?store= in URL if someone opened APK/Web with an invite link!
        const parsed = typeof window !== "undefined" ? parseWalkieInviteInput(window.location.href) : null;
        if (parsed?.code) {
          setJoinCodeInput(parsed.code);
          if (parsed.password) setJoinPassInput(parsed.password);
          if (parsed.role) setJoinAsRole(parsed.role);
        }

        if (!loaded.enabled || !loaded.networkCode) {
          setModeView("setup");
          setShowGuide(true);
        } else {
          setModeView("connected");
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
    if (cfg.enabled && cfg.workerRole === "boss") {
      void fetchNetworkOverview({ date: "all", workerId: "all", preferServer: true })
        .then((ov) => {
          if (ov.channelPin) {
            setSessionInvitePass((prev) => prev || ov.channelPin || "");
          }
        })
        .catch(() => null);
    }
  }, [cfg?.mode, cfg?.networkCode, cfg?.enabled, cfg?.workerRole, refreshCloudBadge]);

  useEffect(() => {
    if (!cfg || !cfg.networkCode || !showQr) {
      setQrDataUrl("");
      return;
    }
    const shareLink =
      cfg.mode === "supabase"
        ? buildWalkieInviteUrl({ code: cfg.networkCode, password: sessionInvitePass || undefined, role: "worker" })
        : `${cfg.serverUrl}/?joinServer=${encodeURIComponent(cfg.serverUrl)}&joinCode=${encodeURIComponent(cfg.networkCode)}`;
    void import("qrcode")
      .then(({ default: QRCode }) => QRCode.toDataURL(shareLink, { width: 220, margin: 1 }))
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [cfg, sessionInvitePass, showQr]);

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

  // 1 combined sync button for ordinary users: pushes local changes + pulls latest catalog
  const handleOneTapSync = async (forceAll = false) => {
    setSyncingAll(true);
    try {
      const saved = await saveSyncNetworkConfig({ ...cfg, enabled: true });
      setCfg(saved);
      const pushRes = await pushLocalChangesToNetwork({ forceAll });
      if (!pushRes.ok) {
        toast.error(pushRes.message);
        return;
      }
      const pullRes = await pullCatalogFromNetwork().catch((e) => {
        toast.error((e as Error).message);
        return null;
      });
      if (pullRes) {
        toast.success("Sinxronlandi!", {
          description: `${pushRes.pushedSales} ta sotuv yuborildi · ${pullRes.productsMerged} ta mahsulot yangilandi`,
        });
      }
    } finally {
      setSyncingAll(false);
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

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(`${label} nusxalandi`);
    } catch {
      toast.info(txt);
    }
  };

  // Handle smart input in Worker channel box: accepts "5024", "savdopro-2026", "5024/4455", or full "#ulash=" link!
  const handleSmartCodeChange = (raw: string) => {
    const parsed = parseWalkieInviteInput(raw);
    if (parsed?.code) {
      setJoinCodeInput(parsed.code);
      if (parsed.password) setJoinPassInput(parsed.password);
      if (parsed.role) setJoinAsRole(parsed.role);
      toast.success(`Taklifnoma o'qildi: Kanal ${parsed.code}`);
      return;
    }
    setJoinCodeInput(raw.toLowerCase().replace(/\s+/g, "-"));
  };

  const handleSelectChannelPreset = async (channel: SavedWalkieChannel | "offline") => {
    if (channel === "offline") {
      await saveCfg({ enabled: false }, "0-Kanal (Oflayn): Hech kimga ulanmaydi");
      setModeView("setup");
      return;
    }
    const cleanCode = channel.code.trim().toLowerCase();
    const st = await checkCloudNetworkStatus(cleanCode);
    if (!st.error && st.exists && st.hasPassword && !channel.passwordHash) {
      setJoinCodeInput(cleanCode);
      setJoinPassInput("");
      setModeView("setup");
      toast.info(`"${cleanCode}" parol bilan himoyalangan — parolni kiriting`);
      return;
    }
    const next = await saveCfg({
      enabled: true,
      mode: "supabase",
      networkCode: cleanCode,
      channelPasswordHash: channel.passwordHash ?? null,
      workerName: channel.workerName || cfg.workerName,
      workerRole: channel.workerRole || cfg.workerRole,
    });
    setModeView("connected");
    setSavedChannels(
      saveWalkieChannelPreset({
        code: cleanCode,
        title: st.title,
        workerName: next.workerName,
        workerRole: next.workerRole,
        passwordHash: channel.passwordHash ?? undefined,
      })
    );
    toast.success(`"${cleanCode}" kanaliga ulandi!`);
    void pullCatalogFromNetwork().catch(() => null);
  };

  const handleOneTapJoin = async () => {
    const cleanName = joinName.trim();
    const code = joinCodeInput.trim().toLowerCase().replace(/\s+/g, "-");
    const pass = joinPassInput.trim();
    if (cleanName.length < 2) {
      toast.error("Ismingizni yozing (masalan: Sarvar)");
      return;
    }
    if (code.length < 3) {
      toast.error("Boshliq bergan kanal raqamini kiriting (kamida 3 belgi)");
      return;
    }
    if (pass.length < 4) {
      toast.error("Parolni kiriting (kamida 4 belgi)");
      return;
    }
    setStoreBusy(true);
    try {
      const check = await verifyOrCreateCloudNetwork({ networkCode: code, password: pass, mode: "verify" });
      if (check.error) {
        toast.error(check.error);
        return;
      }
      if (!check.exists) {
        toast.error(`"${code}" kanali topilmadi`, {
          description: "Raqam to'g'riligini tekshiring yoki yangi do'kon oching.",
        });
        return;
      }
      if (check.hasPassword === false) {
        const setRes = await verifyOrCreateCloudNetwork({
          networkCode: code,
          password: pass,
          mode: "set_password",
          ownerName: cleanName,
        });
        if (!setRes.ok) {
          toast.error(setRes.error || "Parol o'rnatib bo'lmadi");
          return;
        }
      } else if (!check.ok) {
        toast.error("Parol noto'g'ri! Boshliqdan to'g'ri parolni so'rang.");
        return;
      }

      const secretHash = await hashStoreSecret(pass);
      const finalCode = check.code || code;
      await saveCfg({
        enabled: true,
        mode: "supabase",
        networkCode: finalCode,
        channelPasswordHash: secretHash,
        workerName: cleanName,
        workerRole: joinAsRole,
      });
      setSavedChannels(
        saveWalkieChannelPreset({
          code: finalCode,
          title: check.title || finalCode,
          workerName: cleanName,
          workerRole: joinAsRole,
          passwordHash: secretHash,
        })
      );
      setSessionInvitePass(pass);
      setCloudStatus({ exists: true, hasPassword: true, code: finalCode, title: check.title });
      setJoinPassInput("");
      setModeView("connected");
      toast.success(`Tayyor! "${finalCode}" kanaliga ulandingiz!`);
      await pushLocalChangesToNetwork({ forceAll: true, silent: true }).catch(() => null);
      await pullCatalogFromNetwork().catch(() => null);
    } finally {
      setStoreBusy(false);
    }
  };

  const handleOneTapCreateBoss = async () => {
    const cleanName = bossName.trim();
    const code = newChannelCode.trim().toLowerCase().replace(/\s+/g, "-");
    const pass = newChannelPass.trim();
    if (cleanName.length < 2) {
      toast.error("Ismingizni yozing (masalan: Muzaffar)");
      return;
    }
    if (code.length < 3) {
      toast.error("Kanal raqami kamida 3 ta belgidan iborat bo'lsin");
      return;
    }
    if (pass.length < 4) {
      toast.error("Kamida 4 xonali oddiy parol qo'ying (masalan: 4455)");
      return;
    }
    setStoreBusy(true);
    try {
      const res = await verifyOrCreateCloudNetwork({
        networkCode: code,
        password: pass,
        mode: "create",
        title: `${cleanName} do'koni`,
        ownerName: cleanName,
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
        workerName: cleanName,
        workerRole: "boss",
      });
      setSavedChannels(
        saveWalkieChannelPreset({
          code: finalCode,
          title: res.title || finalCode,
          workerName: cleanName,
          workerRole: "boss",
          passwordHash: secretHash,
        })
      );
      setSessionInvitePass(pass);
      setCloudStatus({ exists: true, hasPassword: true, code: finalCode, title: res.title });
      setNewChannelPass("");
      setNewChannelCode(generateEasyChannelCode());
      setModeView("connected");
      toast.success(`Do'kon ochildi! Kanal: ${finalCode}`);
      await pushLocalChangesToNetwork({ forceAll: true, silent: true }).catch(() => null);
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
      setSessionInvitePass(pass);
      setCloudStatus({ exists: true, hasPassword: true, code, title: res.title });
      setChangePassNew("");
      setChangePassOld("");
      setShowChangePass(false);
      toast.success(`"${code}" kanali parol bilan qulflandi!`);
    } finally {
      setStoreBusy(false);
    }
  };

  const inviteUrl = cfg.networkCode
    ? buildWalkieInviteUrl({
        code: cfg.networkCode,
        password: sessionInvitePass || undefined,
        role: "worker",
      })
    : "";

  const telegramInviteMessage = cfg.networkCode
    ? [
        `SavdoPro jamoasiga ulaning:`,
        `Kanal raqami: ${cfg.networkCode}`,
        ...(sessionInvitePass ? [`Parol: ${sessionInvitePass}`] : [`Parolni boshliqdan so'rang`]),
        `Sayt (1 bosishda kirish): ${inviteUrl}`,
      ].join("\n")
    : "";

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Oson Ulanish (Ratsiya Kanali)"
        description="3 soniyada ulanish — boshliq va ishchi uchun eng sodda aloqa"
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 space-y-4 max-w-4xl mx-auto">
        {/* COMPACT UPDATE BAR */}
        <div className="rounded-xl border bg-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-sky-400 shrink-0" />
            <span className="text-xs font-semibold">
              Versiya: <span className="font-mono text-sky-400">v{updateInfo.versionName} (#{updateInfo.versionCode})</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(updateInfo.pendingOtaVersion || webNewVersion) && (
              <Button size="sm" onClick={() => void applyWebBrowserReload(webNewVersion || undefined)}>
                Hoziroq yangilash ({updateInfo.pendingOtaVersion || webNewVersion})
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleCheckUpdate} disabled={checkingUpdate} className="h-8 text-xs gap-1">
              {checkingUpdate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Yangilanish
            </Button>
            <a
              href="https://muzaffarzed.github.io/savdopro/SavdoPro.apk"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-medium hover:bg-emerald-500/20"
            >
              <Download className="h-3.5 w-3.5" /> APK
            </a>
          </div>
        </div>

        {/* VISUAL GUIDE TOGGLE + 3-STEP PHONE/PC MOCKUP WALKTHROUGH */}
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="w-full rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/15 flex items-center justify-between transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <HelpCircle className="h-4 w-4 shrink-0" />
              Qanday ulaniladi? Rasmli ko'rsatma (3 ta oddiy qadam)
            </span>
            {showGuide ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
          </button>
          {showGuide && <ConnectionVisualGuide />}
        </div>

        {/* MIXED CHECKS ONE-TAP CLEANER (only appears if needed!) */}
        {otherSalesCount > 0 && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-rose-200">
              Telefonda boshqa xodimdan aralashib qolgan <strong>{otherSalesCount} ta</strong> chek bor.
            </div>
            <Button
              size="sm"
              variant="destructive"
              disabled={cleaningMixed}
              className="h-8 text-xs gap-1"
              onClick={() => {
                setCleaningMixed(true);
                void purgeOtherWorkersLocalSales()
                  .then((r) => {
                    setOtherSalesCount(0);
                    toast.success(`Tozalandi: ${r.salesRemoved} ta chek ajratildi`);
                  })
                  .finally(() => setCleaningMixed(false));
              }}
            >
              {cleaningMixed ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Begona cheklarni tozalash
            </Button>
          </div>
        )}

        {/* SCREEN 1: ALREADY CONNECTED (SIMPLE 1-TAP VIEW) */}
        {modeView === "connected" && cfg.enabled && cfg.networkCode ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "h-3 w-3 rounded-full",
                        syncState.status === "synced"
                          ? "bg-emerald-400"
                          : syncState.status === "syncing"
                            ? "bg-sky-400 animate-pulse"
                            : syncState.status === "error"
                              ? "bg-rose-400"
                              : "bg-zinc-500"
                      )}
                    />
                    <span className="text-sm font-medium text-emerald-300">Ulangan Kanal:</span>
                    <span className="text-xl font-bold font-mono tracking-tight">{cfg.networkCode}</span>
                    {cfg.workerRole === "boss" && sessionInvitePass && (
                      <button
                        type="button"
                        onClick={() => setShowChannelPin((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-card px-2 py-0.5 text-xs font-mono text-emerald-200 hover:bg-accent"
                        title="Kanal parolini ko'rish"
                      >
                        {showChannelPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        <span>Parol: {showChannelPin ? sessionInvitePass : "••••"}</span>
                      </button>
                    )}
                    {cloudStatus && (
                      <Badge
                        variant="outline"
                        className={
                          cloudStatus.hasPassword
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-[10px]"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-300 text-[10px]"
                        }
                      >
                        {cloudStatus.hasPassword ? "🔒 Parollangan" : "⚠️ Parolsiz"}
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
                    <span>
                      Siz: <strong className="text-foreground">{cfg.workerName}</strong> (
                      {cfg.workerRole === "boss" ? "Boshliq" : "Ishchi"})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowEditProfile((v) => !v)}
                      className="text-sky-400 hover:underline text-[11px]"
                    >
                      Ismni o'zgartirish
                    </button>
                    {cfg.workerRole === "boss" && (
                      <Link to="/boss" className="text-emerald-400 hover:underline text-[11px] font-medium">
                        Boshliq nazorati & Parollar →
                      </Link>
                    )}
                  </div>
                </div>

                <div className="text-right text-xs tabular-nums">
                  <div className="text-muted-foreground">Navbatda:</div>
                  <div className="font-bold text-sm">{syncState.pendingCount} ta chek</div>
                </div>
              </div>

              {showEditProfile && (
                <div className="rounded-xl border bg-card/90 p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Ismingiz</Label>
                    <Input
                      value={cfg.workerName}
                      onChange={(e) => setCfg({ ...cfg, workerName: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      size="sm"
                      variant={cfg.workerRole === "worker" ? "default" : "outline"}
                      onClick={() => setCfg({ ...cfg, workerRole: "worker" })}
                      className="h-8 text-xs"
                    >
                      Ishchi
                    </Button>
                    <Button
                      size="sm"
                      variant={cfg.workerRole === "boss" ? "default" : "outline"}
                      onClick={() => setCfg({ ...cfg, workerRole: "boss" })}
                      className="h-8 text-xs"
                    >
                      Boshliq
                    </Button>
                  </div>
                  <Button
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => {
                      void saveCfg(
                        { workerName: cfg.workerName, workerRole: cfg.workerRole },
                        "Ismingiz yangilandi!"
                      );
                      setShowEditProfile(false);
                    }}
                  >
                    Saqlash
                  </Button>
                </div>
              )}

              {/* ONE BIG SYNC BUTTON */}
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  size="lg"
                  disabled={syncingAll}
                  onClick={() => void handleOneTapSync(false)}
                  className="flex-1 min-w-[200px] gap-2 font-semibold"
                >
                  {syncingAll ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                  Sinxronlash (Yuborish va Yangilash)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setModeView("setup")}
                  className="h-10 gap-1.5 text-xs"
                >
                  <Radio className="h-3.5 w-3.5" /> Boshqa kanal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleSelectChannelPreset("offline")}
                  className="h-10 gap-1.5 text-xs text-muted-foreground"
                >
                  <WifiOff className="h-3.5 w-3.5" /> O'chirish
                </Button>
              </div>

              {cfg.lastPushAt && (
                <div className="text-[11px] text-muted-foreground">
                  Oxirgi aloqa: {fmtDate(cfg.lastPushAt)}
                </div>
              )}

              {/* SIMPLE PASSWORD BLOCK (auto-expanded if unpassworded!) */}
              <div className="pt-2 border-t border-emerald-500/20 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={cloudStatus && !cloudStatus.hasPassword ? "default" : "outline"}
                    onClick={() => setShowChangePass((v) => !v)}
                    className="gap-1.5 text-xs"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {cloudStatus?.hasPassword ? "Parolni o'zgartirish" : "Kanalga Parol Qo'yish"}
                  </Button>
                </div>

                {(showChangePass || (cloudStatus && !cloudStatus.hasPassword)) && (
                  <div className="rounded-xl border bg-card/90 p-3 space-y-2">
                    <div className="text-xs text-muted-foreground">
                      {cloudStatus?.hasPassword
                        ? "Yangi oddiy parol qo'yish uchun eski parolni ham yozing:"
                        : "Begonalar kirmasligi uchun 4+ raqamli oddiy parol yozing (masalan: 4455):"}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        type="password"
                        value={changePassNew}
                        onChange={(e) => setChangePassNew(e.target.value)}
                        placeholder="Yangi oddiy parol * (masalan: 4455)"
                        className={cn("h-9 text-xs", !cloudStatus?.hasPassword && "sm:col-span-2")}
                      />
                      {cloudStatus?.hasPassword && (
                        <Input
                          type="password"
                          value={changePassOld}
                          onChange={(e) => setChangePassOld(e.target.value)}
                          placeholder="Eski parol *"
                          className="h-9 text-xs"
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
            </div>

            {/* SHARE WITH TEAM / WEBSITE CARD */}
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold flex items-center gap-2">
                    <Share2 className="h-4 w-4 text-sky-400" />
                    Ishchini yoki Kompyuterni Ulash
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Ishchingizga shunchaki shu kanal raqami (<strong className="font-mono text-foreground">{cfg.networkCode}</strong>) va parolni ayting — yoki 1 bosishda taklif tashlang:
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setShowQr((v) => !v)} className="gap-1.5 text-xs">
                  <QrCode className="h-3.5 w-3.5" /> {showQr ? "QR yopish" : "QR-kod"}
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => void copyText(telegramInviteMessage, "Tayyor Telegram taklif xabari")}
                  className="gap-1.5 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" /> Telegramga Tayyor Taklifni Nusxalash
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(cfg.networkCode, "Kanal raqami")}
                  className="gap-1.5 text-xs font-mono"
                >
                  <Copy className="h-3.5 w-3.5" /> {cfg.networkCode}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(inviteUrl, "Sayt havolasi")}
                  className="gap-1.5 text-xs"
                >
                  <Globe className="h-3.5 w-3.5" /> Sayt havolasi
                </Button>
              </div>

              {showQr && qrDataUrl && (
                <div className="pt-2 flex flex-col sm:flex-row items-center gap-3 rounded-lg border bg-muted/20 p-3">
                  <img src={qrDataUrl} alt="Taklif QR kodi" className="h-28 w-28 rounded-md bg-white p-1 shrink-0" />
                  <p className="text-xs text-muted-foreground">
                    Ikkinchi telefon kamerasidan skan qilsa to'g'ridan-to'g'ri sizning <strong>{cfg.networkCode}</strong> kanalingiz ochiladi.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* SCREEN 2: SUPER-SIMPLE SETUP ("KIM SIZ? 1 BOSISHDA ULANING") */
          <div className="space-y-4">
            {/* SAVED CHANNELS BAR (if user already joined/created channels before!) */}
            {(savedChannels.length > 0 || cfg.enabled) && (
              <div className="rounded-xl border bg-card p-3.5 space-y-2">
                <div className="text-xs font-semibold text-muted-foreground">Avvalgi kanallaringiz (1 bosishda kirish):</div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSelectChannelPreset("offline")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium",
                      !cfg.enabled
                        ? "border-sky-500 bg-sky-500/15 text-sky-300"
                        : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <WifiOff className="h-3.5 w-3.5" /> 0: Oflayn (Faqat men)
                  </button>
                  {savedChannels.map((ch) => (
                    <div
                      key={ch.code}
                      className="inline-flex items-center rounded-lg border border-border bg-muted/30 text-xs font-mono"
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectChannelPreset(ch)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium hover:text-emerald-300"
                      >
                        <Radio className="h-3.5 w-3.5 text-emerald-400" />
                        <span>{ch.code}</span>
                        {ch.passwordHash && <Lock className="h-3 w-3 opacity-75" />}
                      </button>
                      <button
                        type="button"
                        aria-label={`${ch.code} o'chirish`}
                        onClick={() => setSavedChannels(removeWalkieChannelPreset(ch.code))}
                        className="pr-2 pl-0.5 py-1.5 text-muted-foreground hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {cfg.enabled && cfg.networkCode && (
                    <Button size="sm" variant="ghost" onClick={() => setModeView("connected")} className="text-xs">
                      Orqaga
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* CARD A: FOR WORKER (OR JOINING EXISTING) */}
              <div className="rounded-2xl border border-sky-500/35 bg-sky-500/5 p-5 space-y-3.5">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                    <KeyRound className="h-3 w-3" /> Mavjud do'konga ulanish
                  </div>
                  <h2 className="text-lg font-bold">Men Ishchiman (Ulanaman)</h2>
                  <p className="text-xs text-muted-foreground">
                    Boshliq bergan <strong>Kanal raqami</strong> va <strong>Parol</strong>ni yozsangiz kifoya
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Ismingiz *</Label>
                    <Input
                      value={joinName}
                      onChange={(e) => setJoinName(e.target.value)}
                      placeholder="Masalan: Sarvar"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Kanal raqami (yoki Telegram havolasi) *</Label>
                      <button
                        type="button"
                        onClick={() => setJoinCodeInput("savdopro-2026")}
                        className="text-[11px] font-mono text-sky-300 hover:underline"
                      >
                        savdopro-2026
                      </button>
                    </div>
                    <Input
                      value={joinCodeInput}
                      onChange={(e) => handleSmartCodeChange(e.target.value)}
                      placeholder="Masalan: 5024 (yoki havola tashlang)"
                      className="font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Parol * (4+ belgi)</Label>
                    <Input
                      type="password"
                      value={joinPassInput}
                      onChange={(e) => setJoinPassInput(e.target.value)}
                      placeholder="Masalan: 4455"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={joinAsRole === "worker" ? "default" : "outline"}
                      onClick={() => setJoinAsRole("worker")}
                      className="text-xs"
                    >
                      Ishchi (Faqat meniki)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={joinAsRole === "boss" ? "default" : "outline"}
                      onClick={() => setJoinAsRole("boss")}
                      className="text-xs"
                    >
                      Boshliq (Ikkinchi tel)
                    </Button>
                  </div>
                </div>

                <Button
                  size="lg"
                  disabled={storeBusy}
                  onClick={() => void handleOneTapJoin()}
                  className="w-full gap-2 font-semibold"
                >
                  {storeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
                  Boshliqqa Ulanish
                </Button>
              </div>

              {/* CARD B: FOR BOSS (CREATE NEW CHANNEL IN 1 TAP) */}
              <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-5 space-y-3.5">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                    <Crown className="h-3 w-3" /> 0 dan Yangi Do'kon Ochish
                  </div>
                  <h2 className="text-lg font-bold">Men Boshliqman (Yangi ochaman)</h2>
                  <p className="text-xs text-muted-foreground">
                    Sizga tayyor 4 xonali shaxsiy kanal beriladi — hech kimga aralashmaydi
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Ismingiz *</Label>
                    <Input
                      value={bossName}
                      onChange={(e) => setBossName(e.target.value)}
                      placeholder="Masalan: Muzaffar"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Sizning 4 xonali Kanal raqamingiz</Label>
                      <button
                        type="button"
                        onClick={() => setNewChannelCode(generateEasyChannelCode())}
                        className="text-[11px] text-emerald-300 hover:underline"
                      >
                        Boshqa raqam
                      </button>
                    </div>
                    <Input
                      value={newChannelCode}
                      onChange={(e) => setNewChannelCode(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                      className="font-mono font-bold text-base"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Oddiy Parol qo'ying * (4+ belgi)</Label>
                    <Input
                      type="password"
                      value={newChannelPass}
                      onChange={(e) => setNewChannelPass(e.target.value)}
                      placeholder="Masalan: 4455"
                    />
                  </div>
                </div>

                <Button
                  size="lg"
                  disabled={storeBusy}
                  onClick={() => void handleOneTapCreateBoss()}
                  className="w-full gap-2 font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  {storeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Do'konni Ochish (1 Bosish)
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* LAST ERROR DISPLAY */}
        {cfg.lastSyncError && (
          <div className="text-xs text-rose-300 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 space-y-2">
            <div>Oxirgi xatolik: {cfg.lastSyncError}</div>
            {(cfg.lastSyncError.includes("parol") || cfg.lastSyncError.includes("Parol")) && (
              <Button size="sm" variant="outline" onClick={() => setModeView("setup")} className="h-7 text-xs">
                Kanal parolini qayta kiritish
              </Button>
            )}
          </div>
        )}

        {/* COLLAPSIBLE TECHNICAL / ADVANCED SECTION */}
        <div className="rounded-xl border bg-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/20"
          >
            <span className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" />
              Qo'shimcha / Texnik sozlamalar (Server, Lokal PIN, SQL)
            </span>
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showAdvanced && (
            <div className="p-4 pt-2 border-t grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border p-3.5 space-y-2.5">
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Server className="h-4 w-4 text-primary" /> Texnik amallar & Server turi
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={handleTest} disabled={testing} className="text-xs gap-1">
                    {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                    Aloqani tekshirish
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void handleOneTapSync(true)} disabled={syncingAll} className="text-xs">
                    Hammasini qayta yuklash
                  </Button>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={cfg.mode === "supabase" ? "default" : "outline"}
                    className="flex-1 text-xs gap-1"
                    onClick={() => void saveCfg({ mode: "supabase" }, "Supabase bulut tanlandi")}
                  >
                    <Cloud className="h-3.5 w-3.5" /> Bulut (24/7)
                  </Button>
                  <Button
                    size="sm"
                    variant={cfg.mode === "server" ? "default" : "outline"}
                    className="flex-1 text-xs gap-1"
                    onClick={() => void saveCfg({ mode: "server" }, "Lokal Server tanlandi")}
                  >
                    <Server className="h-3.5 w-3.5" /> Kompyuter LAN
                  </Button>
                </div>
                {cfg.mode === "server" && (
                  <Input
                    value={cfg.serverUrl}
                    onChange={(e) => setCfg({ ...cfg, serverUrl: e.target.value })}
                    placeholder="http://192.168.1.50:8787"
                    className="h-8 text-xs"
                  />
                )}
                <div className="flex items-center justify-between pt-1">
                  <Label htmlFor="auto-sync" className="text-xs">Internet chiqqanda avto-yuborish</Label>
                  <Switch
                    id="auto-sync"
                    checked={cfg.autoSync}
                    onCheckedChange={(v) => void saveCfg({ autoSync: v }, "Saqlandi")}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void import("../../../supabase/migrations/20261203030000_savdopro_complete_cloud_setup.sql?raw")
                        .then((m) => copyText(m.default, "SQL kodi"))
                        .catch(() => toast.error("SQL kodini olishda xato"));
                    }}
                    className="text-xs gap-1"
                  >
                    <Copy className="h-3 w-3" /> SQL nusxalash
                  </Button>
                  <a
                    href={SUPABASE_SQL_EDITOR_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center h-8 px-2.5 rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-400 text-xs"
                  >
                    SQL Editor
                  </a>
                </div>
              </div>

              <div className="rounded-lg border p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
                    <Lock className="h-4 w-4" /> Tez Ekran Qulfi (Ushbu qurilma)
                  </span>
                  <Badge variant="outline" className="text-[10px]">{pinCfg.enabled ? "Yoqilgan" : "O'chiq"}</Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                  <Input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="4–6 raqam (2026)"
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
                          toast.success("PIN saqlandi!");
                        })
                        .catch((e) => toast.error((e as Error).message));
                    }}
                  >
                    PIN saqlash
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
                        toast.info("Saytdan chiqildi");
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
