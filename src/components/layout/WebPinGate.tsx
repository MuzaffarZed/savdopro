import React, { useEffect, useState } from "react";
import { Lock, ShieldCheck, Delete, Radio, UserPlus, WifiOff, Loader2, LogOut, Sparkles, HelpCircle, ChevronUp, ChevronDown } from "lucide-react";
import { ConnectionVisualGuide } from "@/components/tarmoq/ConnectionVisualGuide";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getSyncNetworkConfig } from "@/lib/local-db";
import {
  generateEasyChannelCode,
  getSavedWalkieChannels,
  getWebPinConfig,
  parseWalkieInviteInput,
  signInWebsiteToStore,
  signOutWebsiteStore,
  verifyAndUnlockWebPin,
  type SavedWalkieChannel,
} from "@/lib/web-lock";
import { toast } from "sonner";

interface WebPinGateProps {
  onUnlocked: () => void;
}

export const WebPinGate: React.FC<WebPinGateProps> = ({ onUnlocked }) => {
  const pinCfg = getWebPinConfig();
  const [view, setView] = useState<"pin" | "login" | "create">(
    pinCfg.enabled && pinCfg.pinHash ? "pin" : "login"
  );
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [savedChannels] = useState<SavedWalkieChannel[]>(() => getSavedWalkieChannels());
  const [initialInvite] = useState(() =>
    typeof window !== "undefined" ? parseWalkieInviteInput(window.location.href) : null
  );
  const [storeCode, setStoreCode] = useState(() => {
    if (initialInvite?.code) return initialInvite.code;
    if (typeof window === "undefined") return "";
    const qs = new URLSearchParams(window.location.search);
    return (qs.get("store") || qs.get("kanal") || qs.get("joinCode") || "").trim().toLowerCase().replace(/\s+/g, "-");
  });
  const [password, setPassword] = useState(() => initialInvite?.password || "");
  const [storeTitle, setStoreTitle] = useState("");
  const [profileName, setProfileName] = useState("");
  const [role, setRole] = useState<"boss" | "worker">(() => initialInvite?.role || "boss");
  const [rememberDevice, setRememberDevice] = useState(true);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (storeCode) return;
    void getSyncNetworkConfig()
      .then((cfg) => {
        if (cfg.networkCode) {
          setStoreCode(cfg.networkCode);
        }
        if (
          cfg.workerName &&
          cfg.workerName !== "Foydalanuvchi" &&
          !cfg.workerName.startsWith("Sotuvchi-")
        ) {
          setProfileName((prev) => prev || cfg.workerName);
        }
      })
      .catch(() => null);
  }, [storeCode]);

  const tryUnlockPin = async (candidate: string) => {
    if (candidate.length < 4 || busy) return;
    setBusy(true);
    setError("");
    const ok = await verifyAndUnlockWebPin(candidate);
    setBusy(false);
    if (ok) {
      onUnlocked();
    } else {
      setError("PIN-kod noto'g'ri, qayta urinib ko'ring");
      setPin("");
    }
  };

  const pushDigit = (d: string) => {
    if (pin.length >= 6 || busy) return;
    const next = pin + d;
    setPin(next);
    setError("");
    if (next.length >= 4) {
      void verifyAndUnlockWebPin(next).then((ok) => {
        if (ok) onUnlocked();
      });
    }
  };

  const popDigit = () => {
    setPin((prev) => prev.slice(0, -1));
    setError("");
  };

  const handleStoreSubmit = async (mode: "login" | "create" | "offline_local") => {
    setBusy(true);
    setError("");
    try {
      const res = await signInWebsiteToStore({
        mode,
        networkCode: storeCode,
        password,
        storeTitle,
        profileName,
        role,
        rememberDevice,
      });
      if (res.ok) {
        toast.success(res.message);
        onUnlocked();
      } else {
        setError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (view === "pin") {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/95 backdrop-blur-md p-4">
        <div className="w-full max-w-xs rounded-2xl border border-border/80 bg-card p-6 shadow-2xl space-y-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">SavdoPro Himoya Qulfi</h2>
            <p className="text-xs text-muted-foreground">
              Davom etish uchun 4–6 xonali PIN-kodingizni kiriting
            </p>
          </div>

          <div className="flex items-center justify-center gap-2 py-1">
            {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
              <div
                key={i}
                className={`h-3.5 w-3.5 rounded-full border transition-colors ${
                  i < pin.length ? "bg-sky-400 border-sky-400" : "bg-muted border-border"
                }`}
              />
            ))}
          </div>

          {error && <div className="text-xs font-medium text-rose-400">{error}</div>}

          <div className="grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <Button
                key={d}
                type="button"
                variant="outline"
                className="h-12 text-lg font-mono font-semibold rounded-xl hover:bg-sky-500/10 hover:border-sky-500/40 active:scale-95"
                onClick={() => pushDigit(d)}
              >
                {d}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              className="h-12 rounded-xl text-muted-foreground"
              onClick={popDigit}
              aria-label="O'chirish"
            >
              <Delete className="h-5 w-5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 text-lg font-mono font-semibold rounded-xl hover:bg-sky-500/10 hover:border-sky-500/40 active:scale-95"
              onClick={() => pushDigit("0")}
            >
              0
            </Button>
            <Button
              type="button"
              className="h-12 rounded-xl bg-sky-500 hover:bg-sky-600 text-white"
              disabled={pin.length < 4 || busy}
              onClick={() => void tryUnlockPin(pin)}
              aria-label="Kirish"
            >
              <ShieldCheck className="h-5 w-5" />
            </Button>
          </div>

          <button
            type="button"
            onClick={() => {
              signOutWebsiteStore();
              setView("login");
              setError("");
            }}
            className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            <LogOut className="h-3 w-3" /> Boshqa do'kon / parol bilan kirish
          </button>

          <div className="text-[10px] font-mono text-muted-foreground/50">
            Dasturchi: MuzaffarZed
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/95 backdrop-blur-md p-4 overflow-y-auto">
      <div className={`w-full ${showGuide ? "max-w-3xl" : "max-w-md"} rounded-2xl border border-border/80 bg-card p-5 sm:p-6 shadow-2xl space-y-4 my-auto transition-[max-width] duration-200`}>
        <div className="text-center space-y-1.5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <Radio className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-bold text-foreground">SavdoPro — Oson Kirish</h2>
          <p className="text-xs text-muted-foreground">
            Telefonda olgan <strong>Kanal raqamingiz</strong> va <strong>Parol</strong>ingizni kiriting.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-500/15 flex items-center justify-between transition-colors"
        >
          <span className="inline-flex items-center gap-1.5">
            <HelpCircle className="h-4 w-4 shrink-0" />
            Birinchi marta kiryapsizmi? Rasmli ko'rsatmani ko'rish
          </span>
          {showGuide ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
        </button>

        {showGuide && <ConnectionVisualGuide compact />}

        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/40 border">
          <button
            type="button"
            onClick={() => {
              setView("login");
              setError("");
            }}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              view === "login" ? "bg-sky-500 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Radio className="h-3.5 w-3.5" /> Kanalga kirish
          </button>
          <button
            type="button"
            onClick={() => {
              setView("create");
              if (!storeCode || storeCode === "savdopro-2026") {
                setStoreCode(generateEasyChannelCode());
              }
              setError("");
            }}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              view === "create" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" /> Yangi kanal ochish
          </button>
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void handleStoreSubmit(view === "create" ? "create" : "login");
          }}
        >
          {initialInvite?.code && initialInvite?.password && view === "login" && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200">
              Tayyor taklif ochildi (Kanal: <strong className="font-mono">{initialInvite.code}</strong>) — faqat ismingizni yozib <strong>Kirish</strong> tugmasini bosing!
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs">Kanal raqami (yoki kodi) *</Label>
              {view === "create" && (
                <button
                  type="button"
                  onClick={() => setStoreCode(generateEasyChannelCode())}
                  className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                >
                  <Sparkles className="h-3 w-3" /> Yangi raqam berish
                </button>
              )}
            </div>
            <Input
              value={storeCode}
              onChange={(e) => setStoreCode(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
              placeholder="Masalan: 5024 yoki savdopro-2026"
              className="font-mono"
            />
            {view === "login" && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {savedChannels.map((ch) => (
                  <button
                    key={ch.code}
                    type="button"
                    onClick={() => {
                      setStoreCode(ch.code);
                      if (ch.workerName) setProfileName(ch.workerName);
                      setError("");
                    }}
                    className={`text-[11px] rounded-md border px-2 py-0.5 font-mono transition-colors ${
                      storeCode === ch.code
                        ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    📻 {ch.code}
                  </button>
                ))}
                {!savedChannels.some((c) => c.code === "savdopro-2026") && storeCode !== "savdopro-2026" && (
                  <button
                    type="button"
                    onClick={() => {
                      setStoreCode("savdopro-2026");
                      setError("");
                    }}
                    className="text-[11px] rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors font-mono"
                  >
                    Asosiy: savdopro-2026
                  </button>
                )}
              </div>
            )}
          </div>

          {view === "create" && (
            <div className="space-y-1">
              <Label className="text-xs">Do'kon nomi (ixtiyoriy)</Label>
              <Input
                value={storeTitle}
                onChange={(e) => setStoreTitle(e.target.value)}
                placeholder="Masalan: Baraka Savdo"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Ismingiz *</Label>
              <Input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Masalan: Muzaffar"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Parol * (4+ belgi)</Label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masalan: 4455"
              />
            </div>
          </div>

          {view === "login" && (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant={role === "boss" ? "default" : "outline"}
                onClick={() => setRole("boss")}
              >
                Boshliq (Glavni Admin)
              </Button>
              <Button
                type="button"
                size="sm"
                variant={role === "worker" ? "default" : "outline"}
                onClick={() => setRole("worker")}
              >
                Ishchi (Sotuvchi)
              </Button>
            </div>
          )}

          <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2">
            <span className="text-xs text-muted-foreground">Ushbu qurilmada eslab qolish</span>
            <Switch checked={rememberDevice} onCheckedChange={setRememberDevice} />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 space-y-1">
              <div>{error}</div>
              <div className="text-[11px] text-rose-700/80 dark:text-rose-200/75">
                Eslatma: Ilovadan (APK) «Tarmoq & Yangilanish» bo'limida ko'rsatilgan Do'kon kodi va «Do'konga Veb-Parol Qo'yish» orqali o'rnatilgan parolni kiriting.
              </div>
            </div>
          )}

          <Button
            type="submit"
            className="w-full gap-2"
            disabled={busy}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {view === "create" ? "Yangi Do'kon Yaratish va Kirish" : "Do'konga Kirish"}
          </Button>
        </form>

        <div className="pt-1 flex items-center justify-between border-t border-border/50">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStoreSubmit("offline_local")}
            className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            <WifiOff className="h-3.5 w-3.5" /> Bulutsiz oflayn sinab ko'rish
          </button>
          <span className="text-[10px] font-mono text-muted-foreground/50">
            Dasturchi: MuzaffarZed
          </span>
        </div>
      </div>
    </div>
  );
};
