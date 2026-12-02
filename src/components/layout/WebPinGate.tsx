import React, { useState } from "react";
import { Lock, ShieldCheck, Delete } from "lucide-react";
import { Button } from "@/components/ui/button";
import { verifyAndUnlockWebPin } from "@/lib/web-lock";

interface WebPinGateProps {
  onUnlocked: () => void;
}

export const WebPinGate: React.FC<WebPinGateProps> = ({ onUnlocked }) => {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const tryUnlock = async (candidate: string) => {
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
            onClick={() => void tryUnlock(pin)}
            aria-label="Kirish"
          >
            <ShieldCheck className="h-5 w-5" />
          </Button>
        </div>

        <div className="text-[10px] font-mono text-muted-foreground/50">
          Dasturchi: MuzaffarZed
        </div>
      </div>
    </div>
  );
};
