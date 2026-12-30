import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  GripVertical,
  ListOrdered,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { fmtMoney, getProductUnit } from "@/lib/format";
import { addMissingCanonical35Products, sortDraftByCanonical35 } from "@/lib/canonical-products";
import {
  deleteLocalProduct,
  listLocalProducts,
  reorderLocalProducts,
  updateLocalProduct,
  type LocalProduct,
} from "@/lib/local-db";
import { smartSearchMatch } from "@/lib/search-utils";
import { cn } from "@/lib/utils";

interface ProductOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const EMPTY_PRODUCTS: LocalProduct[] = [];

/**
 * Mahsulotlar ketma-ketligini qo'lda qotirish, joyini almashtirish (▲/▼ yoki # raqam bilan),
 * ⭐ Belgilash, 📊 Grafikda ko'rsatish va o'chirish studiyasi.
 * Eski sotuvlar, mijozlar va qoldiqlarga mutlaqo zarar yetkazmaydi.
 */
export function ProductOrderDialog({ open, onOpenChange }: ProductOrderDialogProps) {
  const qc = useQueryClient();
  const { data: productsData, dataUpdatedAt } = useQuery({
    queryKey: ["local-products-order"],
    queryFn: listLocalProducts,
    enabled: open,
  });
  const products = productsData ?? EMPTY_PRODUCTS;

  const [draft, setDraft] = useState<LocalProduct[]>([]);
  const [search, setSearch] = useState("");
  const [slotDrafts, setSlotDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LocalProduct | null>(null);

  const initializedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      initializedRef.current = false;
      return;
    }
    if (!initializedRef.current && productsData && productsData.length > 0) {
      initializedRef.current = true;
      setDraft(productsData);
      setSlotDrafts({});
      setSearch("");
    }
  }, [open, productsData]);

  const moveByIndex = (fromIndex: number, toIndex: number) => {
    setDraft((prev) => {
      if (fromIndex < 0 || fromIndex >= prev.length) return prev;
      const clamped = Math.max(0, Math.min(prev.length - 1, toIndex));
      if (clamped === fromIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(clamped, 0, moved);
      return next;
    });
  };

  const commitSlotJump = (productId: string, currentIndex: number) => {
    const raw = slotDrafts[productId];
    setSlotDrafts((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
    if (!raw) return;
    const targetNum = parseInt(raw, 10);
    if (!Number.isFinite(targetNum)) return;
    moveByIndex(currentIndex, targetNum - 1);
  };

  const toggleLocalFlag = (id: string, field: "pinned" | "in_chart") => {
    setDraft((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: !p[field] } : p)));
  };

  const sortNaturally = () => {
    setDraft((prev) =>
      [...prev].sort((a, b) => a.name.localeCompare(b.name, "uz", { numeric: true }))
    );
    toast.info("Raqam va alifbo bo'yicha taxlandi — saqlashni unutmang!");
  };

  const pinnedFirstSort = () => {
    setDraft((prev) => {
      const pinned = prev.filter((p) => p.pinned);
      const rest = prev.filter((p) => !p.pinned);
      return [...pinned, ...rest];
    });
    toast.info("⭐ Belgilanganlar tepaga olindi — saqlashni unutmang!");
  };

  const applyCanonicalOrder = () => {
    setDraft((prev) => sortDraftByCanonical35(prev));
    toast.info("35 talik shablon ketma-ketligi qo'llandi — 'Tartibni saqlash' ni bosing!");
  };

  const handleSeedMissing35 = async () => {
    setSaving(true);
    try {
      const res = await addMissingCanonical35Products();
      await qc.invalidateQueries();
      const updated = await listLocalProducts();
      setDraft(updated);
      toast.success(
        res.added > 0
          ? `${res.added} ta yetishmayotgan mahsulot qo'shildi va 35 talik tartib qotirildi!`
          : "Barcha 35 ta mahsulot mavjud va tartib bo'yicha qotirildi!"
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const origById = new Map(products.map((p) => [p.id, p]));
      for (const p of draft) {
        const orig = origById.get(p.id);
        if (orig && (orig.pinned !== p.pinned || orig.in_chart !== p.in_chart)) {
          await updateLocalProduct(p.id, {
            pinned: p.pinned,
            in_chart: p.in_chart,
          });
        }
      }
      await reorderLocalProducts(draft.map((p) => p.id));
      await qc.invalidateQueries();
      toast.success("Mahsulotlar ketma-ketligi doimiy qotirildi!", {
        description: "Endi sotuv bo'lganda ham joyi almashib ketmaydi.",
      });
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message || "Saqlashda xatolik");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteLocalProduct(deleteTarget.id);
      setDraft((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      await qc.invalidateQueries();
      toast.success(`"${deleteTarget.name}" ro'yxatdan olib tashlandi`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeleteTarget(null);
    }
  };

  const visibleEntries = draft
    .map((p, index) => ({ p, index }))
    .filter(({ p }) => {
      if (!search.trim()) return true;
      return (
        smartSearchMatch(p.name, search) ||
        (p.category && smartSearchMatch(p.category, search))
      );
    });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[90vh] flex flex-col p-4 gap-3">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ArrowUpDown className="h-4 w-4 text-primary" />
              Mahsulotlar tartibini qotirish ({draft.length} ta)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Raqamga bosib o'rnini yozing (#1, #2...) yoki ▲/▼ bilan suring. Bu tartib Kassa va Kunlik jadvalda doim saqlanadi.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Mahsulot qidirish..."
                className="pl-8 h-9 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={applyCanonicalOrder}
                className="h-7 text-[11px] gap-1 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
              >
                <ListOrdered className="h-3 w-3" />
                35 talik asosiy tartib
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={sortNaturally}
                className="h-7 text-[11px] gap-1"
              >
                <Sparkles className="h-3 w-3 text-primary" />
                1, 3, 5, 10... raqam bo'yicha
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={pinnedFirstSort}
                className="h-7 text-[11px] gap-1"
              >
                <Star className="h-3 w-3 text-amber-400 fill-amber-400" />
                Belgilanganlar yuqoriga
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={handleSeedMissing35}
                className="h-7 text-[11px] gap-1"
                title="Ro'yxatda yo'q mahsulotlarni 0 narxda qo'shib 35 ta qiladi"
              >
                <Plus className="h-3 w-3 text-primary" />
                Yo'qlarini to'ldirish
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y rounded-lg border bg-card/60">
            {visibleEntries.map(({ p, index }) => (
              <div
                key={p.id}
                draggable={!search.trim()}
                onDragStart={() => setDragIdx(index)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIdx !== null && dragIdx !== index) {
                    moveByIndex(dragIdx, index);
                  }
                  setDragIdx(null);
                }}
                className={cn(
                  "flex items-center gap-1.5 px-2 py-2 text-xs transition-colors",
                  dragIdx === index && "bg-primary/10"
                )}
              >
                <GripVertical className="hidden sm:block h-4 w-4 text-muted-foreground/40 cursor-grab shrink-0" />

                {/* Direct jump position number */}
                <Input
                  type="number"
                  min={1}
                  max={draft.length}
                  inputMode="numeric"
                  value={slotDrafts[p.id] ?? String(index + 1)}
                  onChange={(e) =>
                    setSlotDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                  }
                  onBlur={() => commitSlotJump(p.id, index)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  title="O'rin raqamini kiriting"
                  className="w-11 h-8 px-1 text-center font-mono text-xs font-bold shrink-0"
                />

                {/* Product title + unit/price */}
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-xs truncate">{p.name}</div>
                  <div className="text-[10px] text-muted-foreground font-mono truncate">
                    {fmtMoney(p.sell_price)} · {getProductUnit(p.name, p.category, p.unit)}
                  </div>
                </div>

                {/* Pin / Chart / Up / Down / Delete controls */}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleLocalFlag(p.id, "pinned")}
                    className={cn(
                      "h-8 w-8 rounded-md flex items-center justify-center hover:bg-muted transition-colors",
                      p.pinned ? "text-amber-400" : "text-muted-foreground/40"
                    )}
                    title={p.pinned ? "Belgilangandan olish" : "Belgilash ⭐"}
                  >
                    <Star className={cn("h-3.5 w-3.5", p.pinned && "fill-amber-400")} />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleLocalFlag(p.id, "in_chart")}
                    className={cn(
                      "h-8 w-8 rounded-md flex items-center justify-center hover:bg-muted transition-colors",
                      p.in_chart ? "text-primary" : "text-muted-foreground/40"
                    )}
                    title={p.in_chart ? "Grafik ustunidan olish" : "Grafik ustuniga qo'shish 📊"}
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                  </button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={index === 0}
                    onClick={() => moveByIndex(index, index - 1)}
                    className="h-8 w-8"
                    title="Yuqoriga surish"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={index === draft.length - 1}
                    onClick={() => moveByIndex(index, index + 1)}
                    className="h-8 w-8"
                    title="Pastga surish"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => setDeleteTarget(p)}
                    className="h-8 w-8 text-destructive/80 hover:text-destructive"
                    title="Mahsulotni o'chirish"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            {visibleEntries.length === 0 && (
              <div className="p-6 text-center text-xs text-muted-foreground">
                Mahsulotlar topilmadi
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Bekor
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving} className="font-semibold">
              {saving ? "Saqlanmoqda..." : "Tartibni saqlash"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>"{deleteTarget?.name}" o'chirilsinmi?</AlertDialogTitle>
            <AlertDialogDescription>
              Mahsulot katalogdan olib tashlanadi. Avvalgi sotuvlaringiz va mijozlar hisob-kitobi saqlanib qoladi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              O'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
