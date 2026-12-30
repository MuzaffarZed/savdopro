import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createLocalCustomer, listLocalCustomers, type LocalCustomer } from "@/lib/local-db";
import { useFeatureFlags } from "@/lib/feature-settings";
import { fmtMoney } from "@/lib/format";
import { findSimilarCustomers } from "@/lib/offline-ai";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, Camera, Upload } from "lucide-react";
import { toast } from "sonner";

const LocationPicker = lazy(() =>
  import("@/components/LocationPicker").then((m) => ({ default: m.LocationPicker })),
);

function MapFallback() {
  return <div className="h-[260px] rounded-md border bg-muted/30 animate-pulse" />;
}

const ALL_IMAGE_ACCEPT = "image/*,.heic,.heif,.avif,.webp,.bmp,.tif,.tiff,.dng,image/heic,image/heif,image/avif";

function drawToJpegDataUrl(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxSize: number
): string {
  const scale = Math.min(1, maxSize / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas ishlamadi");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.82);
}

export async function compressImageToDataUrl(file: File, maxSize = 480): Promise<string> {
  // 1) Zamonaviy WebView/Chromium createImageBitmap (EXIF + WebP/AVIF/HEIF)
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        return drawToJpegDataUrl(bitmap, bitmap.width, bitmap.height, maxSize);
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback below
    }
  }
  // 2) Universal FileReader / ObjectURL + Image fallback
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Faylni o'qib bo'lmadi"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Rasm formati noto'g'ri"));
      img.onload = () => {
        try {
          resolve(drawToJpegDataUrl(img, img.width, img.height, maxSize));
        } catch (err) {
          reject(err);
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function NewCustomerDialog({
  open,
  onOpenChange,
  onCreated,
  onSelectExisting,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated?: (customer: LocalCustomer) => void | Promise<void>;
  onSelectExisting?: (customer: LocalCustomer) => void | Promise<void>;
}) {
  const features = useFeatureFlags();
  const qc = useQueryClient();
  const { data: existingCustomers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
    enabled: open,
  });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [openingBalance, setOpeningBalance] = useState("");
  const [creditLimit, setCreditLimit] = useState("");
  const [saving, setSaving] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const similarMatches = useMemo(
    () => findSimilarCustomers(name, phone, existingCustomers),
    [name, phone, existingCustomers]
  );

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setImageUrl(dataUrl);
      toast.success("Rasm lokal saqlandi");
    } catch (e) {
      toast.error("Rasm yuklanmadi", { description: (e as Error).message });
    } finally {
      setUploading(false);
    }
  };

  const resetForm = () => {
    setName("");
    setPhone("");
    setAddress("");
    setLat(null);
    setLng(null);
    setImageUrl(null);
    setOpeningBalance("");
    setCreditLimit("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Mijoz ismini kiriting");
      return;
    }
    setSaving(true);
    try {
      const opening = Number(openingBalance);
      const balance = Number.isFinite(opening) && opening !== 0 ? opening : 0;
      const limit = Number(creditLimit);
      const credit_limit = Number.isFinite(limit) && limit > 0 ? limit : 0;
      const created = await createLocalCustomer({
        name: name.trim(),
        phone: phone.trim() || null,
        address: address.trim() || null,
        latitude: lat,
        longitude: lng,
        image_url: imageUrl,
        opening_balance: balance,
        credit_limit,
      });
      await qc.invalidateQueries({ queryKey: ["customers"] });
      if (onCreated) {
        await onCreated(created);
      }
      toast.success(`"${created.name}" mijoz qo'shildi`);
      resetForm();
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md max-h-[calc(100dvh-1rem)] overflow-hidden p-0 gap-0">
          <DialogHeader className="px-4 pt-4 pb-3 border-b">
            <DialogTitle>Yangi mijoz</DialogTitle>
            <DialogDescription className="sr-only">
              Mijoz ma'lumotlari, rasm va lokatsiya kiritish oynasi
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSubmit(e)}>
            <div className="max-h-[calc(100dvh-8.5rem)] overflow-y-auto px-4 py-3 space-y-3">
              <div className="space-y-1.5">
                <Label>Ism *</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ali Valiyev"
                  required
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label>Telefon</Label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+998..."
                />
                <p className="text-[11px] text-muted-foreground">
                  Telegram bot va elektron cheklar aynan shu raqam orqali mijoz lichkasiga avtomatik yuboriladi.
                </p>
              </div>
              {similarMatches.length > 0 && (
                <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 p-2.5 space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    O&apos;xshash mijoz topildi (dublikat bo&apos;lmasin!):
                  </div>
                  <div className="space-y-1">
                    {similarMatches.map((m) => (
                      <div
                        key={m.customer.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-amber-500/25 bg-background/70 px-2 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate text-foreground">
                            {m.customer.name}
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono truncate">
                            {m.customer.phone || "Tel yo'q"} · Qarz: {fmtMoney(m.customer.balance)}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] shrink-0"
                          onClick={async () => {
                            const handler = onSelectExisting ?? onCreated;
                            if (handler) await handler(m.customer);
                            resetForm();
                            onOpenChange(false);
                          }}
                        >
                          Shuni tanlash
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <Label>Manzil</Label>
                <Input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Ko'cha, uy..."
                />
              </div>
              {features.customersMapRoute && (
                <div className="space-y-1.5">
                  <Label>Lokatsiya (xaritadan tanlang)</Label>
                  <Suspense fallback={<MapFallback />}>
                    <LocationPicker
                      value={lat != null && lng != null ? { lat, lng } : null}
                      onChange={(p) => {
                        setLat(p?.lat ?? null);
                        setLng(p?.lng ?? null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {features.customersShopPhotos && (
                <div className="space-y-1.5">
                  <Label>Rasm</Label>
                  {imageUrl && (
                    <img
                      src={imageUrl}
                      alt=""
                      onClick={() => setPreviewOpen(true)}
                      className="h-40 w-full object-contain bg-muted/40 dark:bg-slate-900/75 p-1 rounded-md border cursor-zoom-in"
                    />
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept={ALL_IMAGE_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.currentTarget.value = "";
                      if (f) void handleUpload(f);
                    }}
                  />
                  <input
                    ref={cameraRef}
                    type="file"
                    accept={ALL_IMAGE_ACCEPT}
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.currentTarget.value = "";
                      if (f) void handleUpload(f);
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileRef.current?.click()}
                      disabled={uploading}
                    >
                      <Upload className="h-4 w-4 mr-1.5" />
                      {uploading ? "Yuklanmoqda..." : "Rasm yuklash"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => cameraRef.current?.click()}
                      disabled={uploading}
                    >
                      <Camera className="h-4 w-4 mr-1.5" /> Rasmga olish
                    </Button>
                    {imageUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setImageUrl(null)}
                      >
                        O'chirish
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <Label>Boshlang'ich qoldiq</Label>
                <MoneyInput
                  allowNegative
                  showWords
                  value={openingBalance}
                  onValueChange={setOpeningBalance}
                  placeholder="0"
                />
                <p className="text-[11px] text-muted-foreground">
                  Musbat son — mijoz qarzdor, manfiy — bizdan oldindan to'lagan. Bo'sh qoldiring agar 0.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Qarz limiti</Label>
                <MoneyInput
                  showWords
                  value={creditLimit}
                  onValueChange={setCreditLimit}
                  placeholder="0 = limitsiz"
                />
                <p className="text-[11px] text-muted-foreground">
                  Mijoz qarzi shu summadan oshsa, sotuv taqiqlanadi. 0 = limit yo'q.
                </p>
              </div>
            </div>
            <DialogFooter className="px-4 py-3 border-t flex-row justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
                className="flex-1 sm:flex-initial"
              >
                Bekor
              </Button>
              <Button type="submit" disabled={!name.trim() || saving} className="flex-1 sm:flex-initial">
                {saving ? "Saqlanmoqda..." : "Saqlash"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {previewOpen && imageUrl && (
        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent className="max-w-lg p-2">
            <img src={imageUrl} alt="Do'kon rasmi" className="w-full max-h-[80vh] object-contain rounded" />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
