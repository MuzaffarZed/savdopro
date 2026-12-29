import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { smartSearchMatch } from "@/lib/search-utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { Plus, Trash2, Package, Pencil, Star, BarChart3, Infinity as InfinityIcon, ArrowUpDown, ArrowUp, ArrowDown, Tag } from "lucide-react";
import { toast } from "sonner";
import { fmtMoney, fmtNum } from "@/lib/format";
import { ProductOrderDialog } from "@/components/pos/ProductOrderDialog";
import { ProductImagePicker } from "@/components/products/ProductImagePicker";
import {
  listLocalProducts,
  createLocalProduct,
  updateLocalProduct,
  deleteLocalProduct,
  reorderLocalProducts,
  type LocalProduct,
} from "@/lib/local-db";
import { pushLocalChangesToNetwork } from "@/lib/network-sync";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/products")({ component: ProductsPage });

function ProductsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [barcode, setBarcode] = useState("");
  const [unit, setUnit] = useState("dona");
  const [sellPrice, setSellPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [initialStock, setInitialStock] = useState("0");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [inChart, setInChart] = useState(true);

  const [search, setSearch] = useState("");
  const [filterScope, setFilterScope] = useState<"all" | "pinned" | "sold" | "chart">("all");
  const [orderOpen, setOrderOpen] = useState(false);
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    category: string;
    barcode: string;
    unit: string;
    sell_price: string;
    cost_price: string;
    stock_qty: string;
    image_url: string | null;
    pinned: boolean;
    in_chart: boolean;
  } | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);

  const { data: products } = useQuery({
    queryKey: ["local-products"],
    queryFn: listLocalProducts,
  });

  const create = useMutation({
    mutationFn: async () => {
      await createLocalProduct({
        name,
        category,
        barcode,
        unit,
        sell_price: Number(sellPrice || 0),
        cost_price: Number(costPrice || 0),
        initial_stock: Number(initialStock || 0),
        image_url: imageUrl,
        pinned,
        in_chart: inChart,
      });
    },
    onSuccess: () => {
      toast.success("Mahsulot qo'shildi (Cheksiz rejim)");
      setOpen(false);
      setName("");
      setCategory("");
      setBarcode("");
      setUnit("dona");
      setSellPrice("");
      setCostPrice("");
      setInitialStock("0");
      setImageUrl(null);
      setPinned(true);
      setInChart(true);
      void qc.invalidateQueries();
      void pushLocalChangesToNetwork({ silent: true });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => deleteLocalProduct(id),
    onSuccess: () => {
      toast.success("O'chirildi");
      void qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const update = useMutation({
    mutationFn: async () => {
      if (!editing) return;
      const trimmed = editing.name.trim();
      if (!trimmed) throw new Error("Nomi bo'sh bo'lmasligi kerak");
      await updateLocalProduct(editing.id, {
        name: trimmed,
        category: editing.category,
        barcode: editing.barcode,
        unit: editing.unit,
        sell_price: Number(editing.sell_price || 0),
        cost_price: Number(editing.cost_price || 0),
        stock_qty: Number(editing.stock_qty || 0),
        image_url: editing.image_url,
        pinned: editing.pinned,
        in_chart: editing.in_chart,
      });
    },
    onSuccess: () => {
      toast.success("Mahsulot va umumiy narxi yangilandi");
      setEditing(null);
      void qc.invalidateQueries();
      void pushLocalChangesToNetwork({ silent: true });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleFlag = async (p: LocalProduct, field: "pinned" | "in_chart") => {
    await updateLocalProduct(p.id, { [field]: !p[field] });
    void qc.invalidateQueries();
  };

  const canQuickMove = !search.trim() && filterScope === "all" && (products?.length ?? 0) > 1;

  const nudgeProduct = async (idx: number, delta: -1 | 1) => {
    const list = products ?? [];
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const nextIds = list.map((x) => x.id);
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);
    await reorderLocalProducts(nextIds);
    void qc.invalidateQueries();
  };

  const startEdit = (p: LocalProduct) => {
    setEditing({
      id: p.id,
      name: p.name,
      category: p.category ?? "",
      barcode: p.barcode ?? "",
      unit: p.unit ?? "dona",
      sell_price: String(p.sell_price ?? 0),
      cost_price: String(p.cost_price ?? 0),
      stock_qty: String(p.stock_qty ?? 0),
      image_url: p.image_url ?? null,
      pinned: !!p.pinned,
      in_chart: p.in_chart ?? true,
    });
  };

  const filtered = (products ?? []).filter((p) => {
    if (filterScope === "pinned" && !p.pinned) return false;
    if (filterScope === "sold" && !(p.sold_qty > 0)) return false;
    if (filterScope === "chart" && !p.in_chart) return false;
    if (!search.trim()) return true;
    return (
      smartSearchMatch(p.name, search) ||
      (p.category && smartSearchMatch(p.category, search)) ||
      (p.barcode && p.barcode.includes(search.trim()))
    );
  });

  return (
    <>
      <PageHeader
        title="Mahsulotlar va Umumiy Narxlar"
        description="Cheksiz mahsulot qo'shish, ketma-ketlikni qotirish va narxlar"
        action={
          <div className="flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="outline" asChild className="gap-1.5">
              <Link to="/pricelist">
                <Tag className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Tez narxlar</span>
              </Link>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setOrderOpen(true)} className="gap-1.5">
              <ArrowUpDown className="h-3.5 w-3.5 text-primary" />
              <span>Tartib</span>
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-4 w-4 mr-1.5" />
                  <span>Yangi mahsulot</span>
                </Button>
              </DialogTrigger>
            <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Yangi mahsulot qo'shish</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Nomi *</Label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Aprel 900 gr." />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1.5">
                    <Label>Umumiy sotuv narxi *</Label>
                    <MoneyInput showWords value={sellPrice} onValueChange={setSellPrice} placeholder="45 000" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Tannarx (ixtiyoriy)</Label>
                    <MoneyInput showWords value={costPrice} onValueChange={setCostPrice} placeholder="0" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1.5">
                    <Label>Kategoriya</Label>
                    <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Parashok / Tuxum" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Birlik</Label>
                    <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="dona / qop / kg" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Astatka (Qoldiq)</Label>
                    <Input type="number" inputMode="decimal" value={initialStock} onChange={(e) => setInitialStock(e.target.value)} placeholder="0" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Shtrix-kod (ixtiyoriy)</Label>
                  <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Skaner kodi..." />
                </div>
                <ProductImagePicker value={imageUrl} onChange={setImageUrl} />
                <div className="flex items-center justify-between rounded-lg border p-2.5">
                  <div className="text-xs">
                    <div className="font-medium">⭐ Belgilangan mahsulot</div>
                    <div className="text-muted-foreground">Tezkor tanlov ro'yxatida chiqadi</div>
                  </div>
                  <Switch checked={pinned} onCheckedChange={setPinned} />
                </div>
                <div className="flex items-center justify-between rounded-lg border p-2.5">
                  <div className="text-xs">
                    <div className="font-medium">📊 Grafik / Kunlik jadvalda</div>
                    <div className="text-muted-foreground">Kunlik hisobot va grafiklarda ko'rinadi</div>
                  </div>
                  <Switch checked={inChart} onCheckedChange={setInChart} />
                </div>
              </div>
              <DialogFooter>
                <Button onClick={() => create.mutate()} disabled={!name.trim() || create.isPending} className="w-full sm:w-auto">
                  Saqlash
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          </div>
        }
      />
      <div className="p-3 lg:p-6 pb-24 lg:pb-6 space-y-3 lg:space-y-4">
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
          <Input placeholder="Nomi, kategoriya yoki shtrix-kod..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full sm:max-w-sm" />
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {[
              { id: "all", label: `Barchasi (${products?.length ?? 0})` },
              { id: "pinned", label: `⭐ Belgilangan (${(products ?? []).filter((x) => x.pinned).length})` },
              { id: "sold", label: `🔥 Sotilganlar (${(products ?? []).filter((x) => x.sold_qty > 0).length})` },
              { id: "chart", label: `📊 Grafikda (${(products ?? []).filter((x) => x.in_chart).length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setFilterScope(t.id as typeof filterScope)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  filterScope === t.id ? "border-primary bg-primary/15 text-primary" : "border-border bg-card text-muted-foreground"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-lg border bg-card overflow-hidden">
          <div className="sm:hidden divide-y">
            {filtered.map((p, idx) => (
              <div key={p.id} className="px-3 py-2.5 flex items-center justify-between gap-2">
                {p.image_url && (
                  <img src={p.image_url} alt={p.name} className="h-11 w-11 rounded-lg object-contain bg-white/95 dark:bg-slate-900/75 p-0.5 border border-border/60 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-sm truncate flex items-center gap-1.5">
                    <span className="font-mono text-[11px] text-muted-foreground shrink-0">#{idx + 1}</span>
                    <span className="truncate">{p.name}</span>
                    {p.pinned && <Star className="h-3 w-3 text-amber-400 fill-amber-400 shrink-0" />}
                  </div>
                  <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5 flex-wrap">
                    <span className="font-mono font-semibold text-primary">{fmtMoney(p.sell_price)}</span>
                    <span>· {p.unit || "dona"}</span>
                    {p.sold_qty > 0 && <span className="text-emerald-400 font-mono">Sotildi: {fmtNum(p.sold_qty)}</span>}
                    {p.stock_qty > 0 ? (
                      <span className="font-mono text-sky-400 font-medium">Astatka: {fmtNum(p.stock_qty)}</span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                        <InfinityIcon className="h-3 w-3" /> Cheksiz
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  {canQuickMove && (
                    <>
                      <Button size="icon" variant="ghost" className="h-8 w-8" disabled={idx === 0} onClick={() => void nudgeProduct(idx, -1)} aria-label="Yuqoriga">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" disabled={idx === filtered.length - 1} onClick={() => void nudgeProduct(idx, 1)} aria-label="Pastga">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void toggleFlag(p, "pinned")} aria-label="Belgilash">
                    <Star className={cn("h-4 w-4", p.pinned ? "text-amber-400 fill-amber-400" : "text-muted-foreground")} />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => startEdit(p)} aria-label="Tahrirlash">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => setRemoveId(p.id)} aria-label="O'chirish">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            {filtered.length === 0 && <div className="px-4 py-12 text-center text-sm text-muted-foreground">Mahsulotlar yo'q</div>}
          </div>

          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm min-w-[680px]">
              <thead className="bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-left w-12">#</th>
                  <th className="px-4 py-2.5 text-left">Nomi</th>
                  <th className="px-4 py-2.5 text-left">Kategoriya</th>
                  <th className="px-4 py-2.5 text-right">Umumiy narx</th>
                  <th className="px-4 py-2.5 text-right">Astatka</th>
                  <th className="px-4 py-2.5 text-right">Sotilgan</th>
                  <th className="px-4 py-2.5 text-center">Holat</th>
                  <th className="px-4 py-2.5 w-44" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((p, idx) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-medium">
                      <div className="flex items-center gap-2">
                        {p.image_url ? (
                          <img src={p.image_url} alt={p.name} className="h-9 w-9 rounded-md object-contain bg-white/95 dark:bg-slate-900/75 p-0.5 border border-border/60 shrink-0" />
                        ) : (
                          <Package className="h-4 w-4 text-muted-foreground shrink-0" />
                        )}
                        <span className="truncate">{p.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{p.category || "—"}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-primary">{fmtMoney(p.sell_price)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {p.stock_qty > 0 ? (
                        <span className="text-sky-400 font-semibold">{fmtNum(p.stock_qty)} {p.unit || "dona"}</span>
                      ) : (
                        <span className="text-muted-foreground">∞ Cheksiz</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{fmtNum(p.sold_qty)} {p.unit || "dona"}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => void toggleFlag(p, "pinned")}
                          className={cn("rounded px-1.5 py-0.5 text-[10px] border inline-flex items-center gap-1", p.pinned ? "bg-amber-500/15 border-amber-500/30 text-amber-400" : "border-border text-muted-foreground")}
                        >
                          <Star className="h-3 w-3" /> Belgilangan
                        </button>
                        <button
                          onClick={() => void toggleFlag(p, "in_chart")}
                          className={cn("rounded px-1.5 py-0.5 text-[10px] border inline-flex items-center gap-1", p.in_chart ? "bg-primary/15 border-primary/30 text-primary" : "border-border text-muted-foreground")}
                        >
                          <BarChart3 className="h-3 w-3" /> Grafik
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {canQuickMove && (
                          <>
                            <Button size="icon" variant="ghost" disabled={idx === 0} onClick={() => void nudgeProduct(idx, -1)} aria-label="Yuqoriga">
                              <ArrowUp className="h-3.5 w-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" disabled={idx === filtered.length - 1} onClick={() => void nudgeProduct(idx, 1)} aria-label="Pastga">
                              <ArrowDown className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        <Button size="icon" variant="ghost" onClick={() => startEdit(p)} aria-label="Tahrirlash">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" onClick={() => setRemoveId(p.id)} aria-label="O'chirish">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">Mahsulotlar yo'q</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <ProductOrderDialog open={orderOpen} onOpenChange={setOrderOpen} />

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Mahsulot va umumiy narxni tahrirlash</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Nomi *</Label>
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <Label>Umumiy sotuv narxi *</Label>
                  <MoneyInput showWords value={editing.sell_price} onValueChange={(v) => setEditing({ ...editing, sell_price: v })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Tannarx</Label>
                  <MoneyInput showWords value={editing.cost_price} onValueChange={(v) => setEditing({ ...editing, cost_price: v })} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1.5">
                  <Label>Kategoriya</Label>
                  <Input value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Birlik</Label>
                  <Input value={editing.unit} onChange={(e) => setEditing({ ...editing, unit: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Astatka (Qoldiq)</Label>
                  <Input type="number" inputMode="decimal" value={editing.stock_qty} onChange={(e) => setEditing({ ...editing, stock_qty: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Shtrix-kod</Label>
                <Input value={editing.barcode} onChange={(e) => setEditing({ ...editing, barcode: e.target.value })} />
              </div>
              <ProductImagePicker value={editing.image_url} onChange={(v) => setEditing({ ...editing, image_url: v })} />
              <div className="flex items-center justify-between rounded-lg border p-2.5">
                <span className="text-xs font-medium">⭐ Belgilangan mahsulot</span>
                <Switch checked={editing.pinned} onCheckedChange={(v) => setEditing({ ...editing, pinned: v })} />
              </div>
              <div className="flex items-center justify-between rounded-lg border p-2.5">
                <span className="text-xs font-medium">📊 Grafik / Kunlik jadvalda ko'rinsin</span>
                <Switch checked={editing.in_chart} onCheckedChange={(v) => setEditing({ ...editing, in_chart: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Bekor</Button>
            <Button onClick={() => update.mutate()} disabled={update.isPending || !editing?.name.trim()}>Saqlash</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removeId} onOpenChange={(v) => !v && setRemoveId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mahsulotni o'chirish?</AlertDialogTitle>
            <AlertDialogDescription>Mahsulot katalogdan olib tashlanadi. Avvalgi sotuv tarixi saqlanib qoladi.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (removeId) remove.mutate(removeId);
                setRemoveId(null);
              }}
            >
              O'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
