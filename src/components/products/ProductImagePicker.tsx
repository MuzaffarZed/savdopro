import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { compressImageToDataUrl } from "@/components/customers/NewCustomerDialog";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";

/**
 * Mahsulot rasmini yuklash yoki kameradan olish komponenti.
 * Telegram Bot vitrinasi va kassa kartalarida ishlatiladi.
 * Dasturchi: MuzaffarZed
 */
export function ProductImagePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File) => {
    setUploading(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 420);
      onChange(dataUrl);
      toast.success("Mahsulot rasmi saqlandi");
    } catch (e) {
      toast.error("Rasm yuklanmadi", { description: (e as Error).message });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <Label className="text-xs">Mahsulot rasmi (Bot va Kassa uchun)</Label>
      {value && (
        <div className="relative rounded-lg border border-border/70 overflow-hidden bg-white/95 dark:bg-slate-900/75 p-1">
          <img
            src={value}
            alt="Mahsulot rasmi"
            className="h-40 w-full object-contain"
          />
          <button
            type="button"
            onClick={() => onChange(null)}
            title="Rasmni o'chirish"
            className="absolute top-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md bg-black/70 text-rose-300 hover:bg-rose-600 hover:text-white transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.heic,.heif,.avif,.webp,.bmp,.tif,.tiff,.dng,image/heic,image/heif,image/avif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.currentTarget.value = "";
          if (f) void handleFile(f);
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*,.heic,.heif,.avif,.webp,.bmp,.tif,.tiff,.dng,image/heic,image/heif,image/avif"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.currentTarget.value = "";
          if (f) void handleFile(f);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1.5"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
        >
          <ImagePlus className="h-3.5 w-3.5" />
          {uploading ? "Siqilmoqda..." : value ? "Almashtirish" : "Rasm yuklash"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1.5"
          onClick={() => cameraRef.current?.click()}
          disabled={uploading}
        >
          <Camera className="h-3.5 w-3.5" />
          Rasmga olish
        </Button>
      </div>
    </div>
  );
}
