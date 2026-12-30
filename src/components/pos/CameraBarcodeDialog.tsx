import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScanBarcode, CameraOff } from "lucide-react";

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
  detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

export function CameraBarcodeDialog({
  open,
  onOpenChange,
  onDetected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectedRef = useRef(onDetected);
  const onOpenChangeRef = useRef(onOpenChange);
  onDetectedRef.current = onDetected;
  onOpenChangeRef.current = onOpenChange;
  const [error, setError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState("");
  const supported = typeof window !== "undefined" && "BarcodeDetector" in window;

  useEffect(() => {
    if (!open) return;
    setError(null);
    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError("Bu brauzerda kamera skaneri mavjud emas");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }

        const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
        if (!Detector) {
          setError("Kamera ochildi, lekin qurilmada avtomatik BarcodeDetector yo'q — pastga kodni kiriting.");
          return;
        }
        const detector = new Detector({
          formats: ["ean_13", "ean_8", "code_128", "code_39", "qr_code", "upc_a", "upc_e"],
        });

        let lastScan = 0;
        const tick = async (ts: number) => {
          if (!active) return;
          if (ts - lastScan > 220 && video && video.readyState >= 2) {
            lastScan = ts;
            try {
              const results = await detector.detect(video);
              const val = results.find((r) => r.rawValue?.trim())?.rawValue?.trim();
              if (val) {
                onDetectedRef.current(val);
                onOpenChangeRef.current(false);
                return;
              }
            } catch {
              // skip single frame errors
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Kameraga ruxsat berilmadi");
      }
    };

    void startCamera();
    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanBarcode className="h-5 w-5 text-primary" />
            Shtrix-kodni kamera bilan o'qish
          </DialogTitle>
          <DialogDescription className="text-xs">
            Tovar shtrix-kodi yoki QR-kodini kameraga tuting — savatga avtomatik tushadi.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="relative rounded-xl overflow-hidden bg-black aspect-[4/3] flex items-center justify-center border">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            <div className="pointer-events-none absolute inset-6 rounded-lg border-2 border-primary/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
            {error && (
              <div className="absolute inset-0 bg-background/90 p-4 flex flex-col items-center justify-center text-center gap-2 text-xs text-muted-foreground">
                <CameraOff className="h-6 w-6 text-rose-400" />
                <span>{error}</span>
              </div>
            )}
          </div>
          {!supported && !error && (
            <div className="text-[11px] text-amber-300">
              Eslatma: Avto-aniqlash Android 9+ Chrome/WebView da ishlaydi.
            </div>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = manualCode.trim();
              if (clean) {
                onDetected(clean);
                setManualCode("");
                onOpenChange(false);
              }
            }}
          >
            <Input
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Yoki shtrix-kodni yozing..."
              className="h-9 text-xs font-mono"
            />
            <Button type="submit" size="sm" className="h-9">
              Topish
            </Button>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
