import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { verifySafetyPin } from "@/lib/safety-pin";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onVerified: () => void;
}

export function BossPinPromptDialog({
  open,
  onOpenChange,
  title = "Boshliq PIN-kodi talab qilinadi",
  description = "Ushbu muhim amalni tasdiqlash uchun Boshliq xavfsizlik PIN-kodini kiriting.",
  onVerified,
}: Props) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setPin("");
      setError("");
    }
  }, [open]);

  const handleConfirm = () => {
    if (!verifySafetyPin(pin)) {
      setError("PIN-kod noto'g'ri! Qaytadan tekshirib kiriting.");
      return;
    }
    onOpenChange(false);
    onVerified();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Lock className="h-4 w-4 text-amber-500" />
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs">{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1">
          <Input
            type="password"
            inputMode="numeric"
            maxLength={8}
            autoFocus
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, ""));
              setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pin.length >= 4) handleConfirm();
            }}
            placeholder="4–8 xonali PIN..."
            className="h-10 text-center font-mono text-base tracking-[0.35em]"
          />
          {error && <div className="text-[11px] text-destructive font-medium text-center">{error}</div>}
        </div>
        <DialogFooter className="gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Bekor
          </Button>
          <Button type="button" size="sm" disabled={pin.length < 4} onClick={handleConfirm}>
            Tasdiqlash
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
