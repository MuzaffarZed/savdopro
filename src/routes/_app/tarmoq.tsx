import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import QRCode from "qrcode";
import {
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  Loader2,
  QrCode,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  UploadCloud,
  UserCheck,
  Wifi,
  Lock,
  Globe,
  LogOut,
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
  getWebPinConfig,
  signOutWebsiteStore,
  type WebPinConfig,
} from "@/lib/web-lock";
import {
  getSyncNetworkConfig,
  saveSyncNetworkConfig,
  subscribeLocalDB,
  type SyncNetworkConfig,
} from "@/lib/local-db";
import {
  checkCloudNetworkStatus,
  consumeNetworkJoinUrlParams,
  getNetworkSyncState,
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
  const [pinCfg, setPinCfg] = useState<WebPinConfig>(getWebPinConfig);
  const [newPinInput, setNewPinInput] = useState("");
  const [pinOnApk, setPinOnApk] = useState<boolean>(() => getWebPinConfig().applyOnNativeApk);
  const [newStoreCode, setNewStoreCode] = useState("");
  const [newStoreTitle, setNewStoreTitle] = useState("");
  const [storeAdminPass, setStoreAdminPass] = useState("");
  const [oldStorePass, setOldStorePass] = useState("");
  const [storeBusy, setStoreBusy] = useState(false);
  const [storeActionMode, setStoreActionMode] = useState<"protect" | "create">("protect");
  const [cloudStoreStatus, setCloudStoreStatus] = useState<{
    exists: boolean;
    hasPassword: boolean;
    code: string;
    title?: string;
  } | null>(null);

  useEffect(() => {
    if (!cfg || cfg.mode !== "supabase" || (cfg.networkCode || "").trim().length < 3) {
      setCloudStoreStatus(null);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void checkCloudNetworkStatus(cfg.networkCode).then((st) => {
        if (alive && !st.error) setCloudStoreStatus(st);
      });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [cfg?.mode, cfg?.networkCode]);

  useEffect(() => {
    void consumeNetworkJoinUrlParams()
      .catch(() => false)
      .then(() => getSyncNetworkConfig())
      .then((loaded) => {
        setCfg(loaded);
        return refreshPendingStatus();
      });
    const unsubDb = subscribeLocalDB((store) => {
      if (store === "meta") {
        void getSyncNetworkConfig().then((latest) =>
          setCfg((prev) => (prev && (prev.serverUrl || !latest.serverUrl) ? prev : latest))
        );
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
    if (!cfg) return;
    const base =
      typeof window !== "undefined" && !window.location.protocol.startsWith("file")
        ? window.location.origin + (window.location.pathname.startsWith("/savdopro") ? "/savdopro/tarmoq" : "/tarmoq")
        : "https://muzaffarzed.github.io/savdopro/tarmoq";
    const srvParam = cfg.mode === "supabase" ? "supabase" : cfg.serverUrl || lanSuggestions[0] || "";
    if (!srvParam) {
      setQrDataUrl("");
      return;
    }
    const joinLink = `${base}?joinServer=${encodeURIComponent(srvParam)}&joinCode=${encodeURIComponent(cfg.networkCode)}`;
    void QRCode.toDataURL(joinLink, { width: 220, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(""));
  }, [cfg, lanSuggestions]);

  if (!cfg) return null;

  const saveCfg = async (patch: Partial<SyncNetworkConfig>, message = "Saqlandi!") => {
    const next = await saveSyncNetworkConfig(patch);
    setCfg(next);
    await refreshPendingStatus();
    toast.success(message);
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
      if (res.lanUrls?.length) {
        setLanSuggestions(res.lanUrls);
      }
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
      toast.success("Katalog yuklandi!", {
        description: `${res.productsMerged} ta yangi mahsulot, ${res.customersMerged} ta yangi mijoz qo'shildi`,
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

  const srvParam = cfg.mode === "supabase" ? "supabase" : cfg.serverUrl || lanSuggestions[0] || "";
  const joinUrl =
    srvParam
      ? `${typeof window !== "undefined" ? window.location.origin : "https://muzaffarzed.github.io"}${typeof window !== "undefined" && window.location.pathname.startsWith("/savdopro") ? "/savdopro" : ""}/tarmoq?joinServer=${encodeURIComponent(srvParam)}&joinCode=${encodeURIComponent(cfg.networkCode)}`
      : "";

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Tarmoq & Tez Yangilanish"
        description="1–2 soniyali ichki yangilanish, ishchi shaxsiyati va yagona server sinxronizatsiyasi"
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* CARD 1: FAST UPDATE CENTER */}
        <div className="rounded-xl border bg-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-400" />
                Tez Yangilanish (Hot OTA + APK)
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Yangi funksiya chiqqanda APK qayta o'rnatmasdan ~1–2 soniyada yangilash
              </p>
            </div>
            <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30 font-mono">
              v{updateInfo.versionName}
            </Badge>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div>
              <span className="text-muted-foreground block">Ilova kodi:</span>
              <span className="font-semibold">APK #{updateInfo.versionCode} ({updateInfo.isNative ? "Android" : "Brauzer"})</span>
            </div>
            <div>
              <span className="text-muted-foreground block">Faol OTA moduli:</span>
              <span className="font-semibold font-mono">{updateInfo.otaVersion}</span>
            </div>
          </div>

          {(updateInfo.pendingOtaVersion || webNewVersion) && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 flex items-center justify-between gap-2">
              <div className="text-xs text-emerald-300 font-medium">
                Yangi versiya ({updateInfo.pendingOtaVersion || webNewVersion}) tayyor!
              </div>
              <Button size="sm" onClick={() => void applyWebBrowserReload(webNewVersion || undefined)}>
                Hoziroq qo'llash
              </Button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={handleCheckUpdate} disabled={checkingUpdate} className="gap-2">
              {checkingUpdate ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Yangilanishni tekshirish
            </Button>
            <a
              href="https://muzaffarzed.github.io/savdopro/SavdoPro.apk"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-medium hover:bg-emerald-500/20 transition-colors"
            >
              <Download className="h-3.5 w-3.5" /> Yangi APK yuklash (v{updateInfo.versionName})
            </a>
          </div>
        </div>

        {/* CARD 2: WORKER IDENTITY */}
        <div className="rounded-xl border bg-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-emerald-400" />
                Bu qurilma kimniki? (Ishchi / Boshliq)
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Boshliq kompyuterida har bir ishchini alohida ajratib ko'rish uchun ismingizni kiriting
              </p>
            </div>
            <Badge variant="outline">{cfg.workerRole === "boss" ? "Boshliq" : "Ishchi"}</Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Ismingiz (masalan: Sarvar)</Label>
              <Input
                value={cfg.workerName}
                onChange={(e) => setCfg({ ...cfg, workerName: e.target.value })}
                placeholder="Sarvar aka"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Bo'lim / Mashina (masalan: 1-Mashina)</Label>
              <Input
                value={cfg.branchLabel}
                onChange={(e) => setCfg({ ...cfg, branchLabel: e.target.value })}
                placeholder="1-Mashina"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={cfg.workerRole === "worker" ? "default" : "outline"}
                onClick={() => setCfg({ ...cfg, workerRole: "worker" })}
              >
                Ishchi (Savdo)
              </Button>
              <Button
                size="sm"
                variant={cfg.workerRole === "boss" ? "default" : "outline"}
                onClick={() => setCfg({ ...cfg, workerRole: "boss" })}
              >
                Boshliq (Nazorat)
              </Button>
            </div>
            <Button size="sm" onClick={() => void saveCfg(cfg, "Ishchi profili saqlandi")}>
              Profilni saqlash
            </Button>
          </div>
          <div className="text-[11px] text-muted-foreground font-mono">
            Qurilma ID: {cfg.workerId} · {cfg.deviceId}
          </div>
        </div>

        {/* CARD 3: UNIFIED NETWORK CONNECTION */}
        <div className="rounded-xl border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Wifi className="h-4 w-4 text-primary" />
                Yagona Tarmoq Serveriga Ulanish
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Internet yaxshi bo'lganda sotuvlar va qarzlar avtomatik markazga yuboriladi
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="sync-enable" className="text-xs">Yoqish</Label>
              <Switch
                id="sync-enable"
                checked={cfg.enabled}
                onCheckedChange={(v) => void saveCfg({ enabled: v }, v ? "Tarmoq yoqildi" : "Oflayn rejim")}
              />
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              size="sm"
              variant={cfg.mode === "server" ? "default" : "outline"}
              className="flex-1 gap-1.5"
              onClick={() => setCfg({ ...cfg, mode: "server" })}
            >
              <Server className="h-4 w-4" /> Kompyuter / URL Server
            </Button>
            <Button
              size="sm"
              variant={cfg.mode === "supabase" ? "default" : "outline"}
              className="flex-1 gap-1.5"
              onClick={() => setCfg({ ...cfg, mode: "supabase" })}
            >
              <Cloud className="h-4 w-4" /> Supabase 24/7 Bulut
            </Button>
          </div>

          {cfg.mode === "server" && (
            <div className="space-y-1.5">
              <Label className="text-xs">Server manzili (URL)</Label>
              <Input
                value={cfg.serverUrl}
                onChange={(e) => setCfg({ ...cfg, serverUrl: e.target.value })}
                placeholder="http://192.168.1.50:8787 yoki https://....trycloudflare.com"
              />
              {lanSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {lanSuggestions.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setCfg({ ...cfg, serverUrl: u })}
                      className="text-[11px] rounded border px-2 py-0.5 hover:bg-accent"
                    >
                      {u}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">Do'kon kodi (Tarmoq & Website kirish kodi)</Label>
                {cfg.networkCode && (
                  <button
                    type="button"
                    onClick={() => void copyText(cfg.networkCode, "Do'kon kodi")}
                    className="text-[11px] text-sky-400 hover:underline font-mono"
                  >
                    Nusxalash
                  </button>
                )}
              </div>
              <Input
                value={cfg.networkCode}
                onChange={(e) => setCfg({ ...cfg, networkCode: e.target.value.toLowerCase().replace(/\s+/g, "-") })}
                placeholder="savdopro-2026"
                className="font-mono"
              />
            </div>
            <div className="flex items-end pb-1">
              <div className="flex items-center gap-2">
                <Switch
                  id="auto-sync"
                  checked={cfg.autoSync}
                  onCheckedChange={(v) => void saveCfg({ autoSync: v }, "Avto-sinxronlash yangilandi")}
                />
                <Label htmlFor="auto-sync" className="text-xs">Internet chiqqanda avtomatik yuborish</Label>
              </div>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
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
              <span>
                Navbatda: <strong className="tabular-nums">{syncState.pendingCount} ta</strong> sotuv/to'lov
              </span>
            </div>
            <span className="text-muted-foreground">
              Oxirgi aloqa: {cfg.lastPushAt ? fmtDate(cfg.lastPushAt) : "Hali yo'q"}
            </span>
          </div>

          {cfg.mode === "supabase" && (
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-300">
                  Do'kon Veb-Paroli va Shaxsiy Do'kon (APK ↔ Website)
                </div>
                {cloudStoreStatus && (
                  <Badge
                    variant="outline"
                    className={
                      cloudStoreStatus.hasPassword
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-[10px]"
                        : "border-amber-500/40 bg-amber-500/15 text-amber-300 text-[10px]"
                    }
                  >
                    {cloudStoreStatus.hasPassword
                      ? `Himoyalangan (${cloudStoreStatus.code})`
                      : cloudStoreStatus.exists
                        ? `Parol qo'yilmagan (${cloudStoreStatus.code})`
                        : `Yangi kod (${cloudStoreStatus.code})`}
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Shu yerda qo'yilgan <strong>Do'kon kodi</strong> va <strong>Parol</strong> bilan to'g'ridan-to'g'ri{" "}
                <span className="font-mono text-sky-300">muzaffarzed.github.io/savdopro/</span> saytiga kirasiz.
              </p>

              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted/40 p-1 border">
                <button
                  type="button"
                  onClick={() => setStoreActionMode("protect")}
                  className={cn(
                    "py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors truncate",
                    storeActionMode === "protect"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {cfg.networkCode ? `Joriy: ${cfg.networkCode}` : "Amaldagi do'kon paroli"}
                </button>
                <button
                  type="button"
                  onClick={() => setStoreActionMode("create")}
                  className={cn(
                    "py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors truncate",
                    storeActionMode === "create"
                      ? "bg-sky-600 text-white shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  + Yangi do'kon ochish
                </button>
              </div>

              {storeActionMode === "create" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    value={newStoreCode}
                    onChange={(e) => setNewStoreCode(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                    placeholder="Yangi do'kon kodi * (masalan: baraka-01)"
                    className="h-8 text-xs font-mono"
                  />
                  <Input
                    value={newStoreTitle}
                    onChange={(e) => setNewStoreTitle(e.target.value)}
                    placeholder="Do'kon nomi (masalan: Baraka Savdo)"
                    className="h-8 text-xs"
                  />
                  <Input
                    type="password"
                    value={storeAdminPass}
                    onChange={(e) => setStoreAdminPass(e.target.value)}
                    placeholder="Yangi Shaxsiy / Admin parol * (4+ belgi)"
                    className="h-8 text-xs sm:col-span-2"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    type="password"
                    value={storeAdminPass}
                    onChange={(e) => setStoreAdminPass(e.target.value)}
                    placeholder="Yangi Veb / Admin parol * (4+ belgi)"
                    className={cn("h-8 text-xs", !cloudStoreStatus?.hasPassword && "sm:col-span-2")}
                  />
                  {cloudStoreStatus?.hasPassword && (
                    <Input
                      type="password"
                      value={oldStorePass}
                      onChange={(e) => setOldStorePass(e.target.value)}
                      placeholder="Eski parol (almashtirish uchun) *"
                      className="h-8 text-xs"
                    />
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={storeBusy}
                  onClick={() => {
                    const isCreate = storeActionMode === "create";
                    const targetCode = (isCreate ? newStoreCode : cfg.networkCode).trim().toLowerCase().replace(/\s+/g, "-");
                    if (targetCode.length < 3) {
                      toast.error("Do'kon kodi kamida 3 ta belgidan iborat bo'lsin");
                      return;
                    }
                    if (storeAdminPass.trim().length < 4) {
                      toast.error("Parol kamida 4 ta belgidan iborat bo'lsin");
                      return;
                    }
                    const rpcMode: "create" | "set_password" = isCreate
                      ? "create"
                      : cloudStoreStatus?.exists === false
                        ? "create"
                        : "set_password";

                    setStoreBusy(true);
                    void verifyOrCreateCloudNetwork({
                      networkCode: targetCode,
                      password: storeAdminPass,
                      mode: rpcMode,
                      title: newStoreTitle,
                      ownerName: cfg.workerName,
                      oldPassword: oldStorePass,
                    })
                      .then(async (res) => {
                        if (!res.ok) {
                          if ((res.error || "").includes("Could not find the function")) {
                            toast.error("Supabase SQL hali o'rnatilmagan!", {
                              description: "Pastdagi 'To'liq SQL kodini nusxalash' tugmasini bosib Supabase SQL Editor da 1 marta Run qiling.",
                            });
                          } else {
                            toast.error(res.error || "Saqlab bo'lmadi");
                          }
                          return;
                        }
                        const finalCode = res.code || targetCode;
                        await saveCfg(
                          { enabled: true, mode: "supabase", networkCode: finalCode, workerRole: "boss" },
                          `Do'kon (${finalCode}) parol bilan himoyalandi!`
                        );
                        setCloudStoreStatus({
                          exists: true,
                          hasPassword: true,
                          code: finalCode,
                          title: res.title,
                        });
                        setStoreAdminPass("");
                        setOldStorePass("");
                        setNewStoreCode("");
                        setNewStoreTitle("");
                        setStoreActionMode("protect");
                        if (isCreate || rpcMode === "create") {
                          const pushRes = await pushLocalChangesToNetwork({ forceAll: true, silent: true });
                          if (pushRes.ok) {
                            toast.success("Yangi do'kon bazasi saytga yuklandi!");
                          }
                        }
                      })
                      .finally(() => setStoreBusy(false));
                  }}
                >
                  {storeBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Lock className="h-3.5 w-3.5 mr-1" />}
                  {storeActionMode === "create"
                    ? "Yangi Do'kon Yaratish va Yuklash"
                    : cloudStoreStatus?.hasPassword
                      ? "Veb-Parolni Yangilash"
                      : "Do'konga Veb-Parol Qo'yish"}
                </Button>

                {cfg.networkCode && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs border-sky-500/30 text-sky-300 hover:bg-sky-500/10"
                    onClick={() =>
                      void copyText(
                        `https://muzaffarzed.github.io/savdopro/?store=${encodeURIComponent(cfg.networkCode)}`,
                        "Saytga kirish havolasi"
                      )
                    }
                  >
                    <Globe className="h-3.5 w-3.5" /> Sayt kirish havolasi
                  </Button>
                )}
              </div>
            </div>
          )}

          {cfg.lastSyncError && (
            <div className="text-xs text-rose-300 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 space-y-2">
              <div>Oxirgi xatolik: {cfg.lastSyncError}</div>
              {(cfg.lastSyncError.includes("Could not find the function") ||
                cfg.lastSyncError.includes("schema cache") ||
                cfg.lastSyncError.includes("sp_sync_")) && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-200 space-y-2">
                  <div className="font-semibold">
                    Sabab: Supabase loyihangizga hali SQL jadvallar o'rnatilmagan!
                  </div>
                  <div className="text-[11px] text-amber-200/85">
                    Pastdagi 2 ta tugmadan SQL kodini nusxalab Supabase SQL Editor ga 1 marta joylab Run bosing — shundan keyin barcha navbatlar avtomatik saytga chiqadi:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] border-amber-400/40 text-amber-200 hover:bg-amber-500/20"
                      onClick={() => void copyText(SUPABASE_SQL_SNIPPET, "To'liq SQL kodi")}
                    >
                      <Copy className="h-3 w-3 mr-1" /> SQL kodini nusxalash
                    </Button>
                    <a
                      href={SUPABASE_SQL_EDITOR_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-amber-500 text-slate-950 font-semibold text-[11px] hover:bg-amber-400"
                    >
                      Supabase SQL Editor ochish
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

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
              Hammasini qayta yuklash
            </Button>
          </div>
        </div>

        {/* CARD 4: QR SHARE & SERVER LAUNCH GUIDE */}
        <div className="rounded-xl border bg-card p-5 space-y-4">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <QrCode className="h-4 w-4 text-amber-400" />
            Ishchilarni 1 Skan Bilan Tarmoqqa Qo'shish
          </h2>

          {qrDataUrl ? (
            <div className="flex flex-col sm:flex-row items-center gap-4 rounded-lg border bg-muted/20 p-3">
              <img src={qrDataUrl} alt="Tarmoq QR kodi" className="h-36 w-36 rounded-lg bg-white p-1.5" />
              <div className="space-y-2 text-xs">
                <div className="font-medium">Tezkor ulanish havolasi tayyor:</div>
                <p className="text-muted-foreground">
                  Ushbu havolani Telegramdan ishchilarga tashlasangiz yoki kameradan skan qilsalar,
                  server manzili va maxfiy kod avtomatik o'rnashadi.
                </p>
                <Button size="sm" variant="outline" onClick={() => void copyText(joinUrl, "Ulanish havolasi")} className="gap-1.5">
                  <Copy className="h-3.5 w-3.5" /> Havolani nusxalash
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
              Avval yuqoridan Server manzilini (yoki Supabase rejimini) kiriting — shu yerda ishchilar uchun tayyor QR-kod chiqadi.
            </div>
          )}

          <div className="rounded-lg border bg-muted/30 p-3.5 space-y-2 text-xs">
            <div className="font-semibold flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-primary" /> Kompyuter yoki Bulut Serverini yoqish:
            </div>
            <p className="text-muted-foreground">
              1) <strong>Boshliq Kompyuteri (bugun tayyor):</strong> <code className="text-foreground">sync-server/SavdoPro-Tarmoq-Server.bat</code> faylini ikki marta bosing — kompyuterda 8787-port va <code className="text-foreground">cloudflared</code> HTTPS tunnel ochiladi.
            </p>
            <p className="text-muted-foreground">
              2) <strong>Supabase 24/7 Bulut:</strong> Agar kompyuter o'chib yursa ham ishlashi uchun Supabase SQL Editor ga{" "}
              <code className="text-foreground">20261203030000_savdopro_complete_cloud_setup.sql</code> skriptini 1 marta joylang.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyText(SUPABASE_SQL_SNIPPET, "To'liq SQL kodi")}
                className="gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" /> To'liq SQL kodini nusxalash
              </Button>
              <a
                href={SUPABASE_SQL_EDITOR_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-400 text-xs font-medium hover:bg-sky-500/20 transition-colors"
              >
                Supabase SQL Editor ochish
              </a>
            </div>
          </div>
        </div>

        {/* CARD 5: OFFICIAL WEBSITE & WEB PIN SECURITY */}
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2 text-sky-400">
                <Globe className="h-4 w-4" />
                Tez PIN-kod Qulfi (Ushbu Qurilma Uchun)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Rasmiy{" "}
                <a
                  href="https://muzaffarzed.github.io/savdopro/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-300 underline font-mono"
                >
                  muzaffarzed.github.io/savdopro/
                </a>{" "}
                saytiga boshqa kompyuter/telefondan kirish paroli yuqoridagi «Do'kon Veb-Paroli» bo'limida o'rnatiladi. Bu yerdagi PIN-kod esa aynan shu qurilmada tezkor qulf qo'yish uchun xizmat qiladi.
              </p>
            </div>
            <Badge
              variant="outline"
              className={
                pinCfg.enabled
                  ? "border-emerald-500/40 text-emerald-300 bg-emerald-500/15 text-[11px]"
                  : "border-border text-muted-foreground text-[11px]"
              }
            >
              {pinCfg.enabled ? "PIN Himoya Yoqilgan" : "PIN O'rnatilmagan"}
            </Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-amber-400" />
                Yangi 4–6 xonali PIN-kod
              </Label>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="Masalan: 2026"
                value={newPinInput}
                onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="font-mono"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-card/60 px-3 py-2">
              <div className="text-xs">
                <div className="font-medium">APK ilovada ham so'ralsinmi?</div>
                <div className="text-[10px] text-muted-foreground">O'chiq bo'lsa faqat brauzer saytda so'raydi</div>
              </div>
              <Switch checked={pinOnApk} onCheckedChange={setPinOnApk} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="gap-1.5 bg-sky-500 hover:bg-sky-600 text-white"
              onClick={() => {
                void enableWebPinLock(newPinInput, pinOnApk)
                  .then(() => {
                    setPinCfg(getWebPinConfig());
                    setNewPinInput("");
                    toast.success("PIN-kod himoyasi saqlandi!");
                  })
                  .catch((e) => toast.error((e as Error).message));
              }}
            >
              <Lock className="h-3.5 w-3.5" /> PIN-kodni saqlash
            </Button>
            {pinCfg.enabled && (
              <Button
                size="sm"
                variant="outline"
                className="text-rose-400 border-rose-500/40 hover:bg-rose-500/10"
                onClick={() => {
                  disableWebPinLock();
                  setPinCfg(getWebPinConfig());
                  toast.success("PIN-kod himoyasi o'chirildi");
                }}
              >
                PIN himoyani o'chirish
              </Button>
            )}
            {!isAndroidNativeApp() && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  signOutWebsiteStore();
                  toast.info("Do'kon hisobidan chiqildi");
                }}
              >
                <LogOut className="h-3.5 w-3.5" /> Chiqish / Boshqa do'konga kirish
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
