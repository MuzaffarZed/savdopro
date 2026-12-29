import { useState, useMemo, useRef, useEffect, useDeferredValue, lazy, Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Search,
  Plus,
  Minus,
  Trash2,
  ShoppingBag,
  Banknote,
  CreditCard,
  User,
  UserPlus,
  Printer,
  X,
  Layers,
  PauseCircle,
  Check,
  ChevronsUpDown,
  ArrowLeft,
  Egg,
  Bell,
  Star,
  BarChart3,
  Edit3,
  LayoutGrid,
  List,
  PackagePlus,
  Save,
  History,
  Flame,
  AlertTriangle,
  ArrowUpDown,
  RotateCcw,
  MessageSquare,
  Mic,
  ScanBarcode,
  Bluetooth,
  Send,
  Receipt,
  CalendarClock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { PageHeader } from "@/components/layout/PageHeader";
import { NasiyaSettingsDialog } from "@/components/nasiya/NasiyaSettingsDialog";
import { DailyEggPriceDialog } from "@/components/pos/DailyEggPriceDialog";
import { ProductOrderDialog } from "@/components/pos/ProductOrderDialog";
import { ProductImagePicker } from "@/components/products/ProductImagePicker";
import { NewCustomerDialog } from "@/components/customers/NewCustomerDialog";
import { QuickExpenseDialog } from "@/components/expenses/QuickExpenseDialog";
import { UnassignedSalesRepair } from "@/components/sales/UnassignedSalesRepair";
import {
  fmtMoney,
  fmtNum,
  getProductUnit,
  localDateISO,
  newIdempotencyKey,
} from "@/lib/format";
import {
  calculateLineTotal,
  calculateSaleFinancials,
  evaluateCalcExpression,
  parseNumericOrCalc,
  roundQty,
  safeNumber,
} from "@/lib/accounting";
import { useAuth } from "@/lib/auth-context";
import {
  getPOSCatalog,
  listLocalWarehouses,
  listLocalBranches,
  listLocalCustomers,
  getAllCustomerLastPrices,
  getCustomerLastSale,
  processLocalSale,
  createLocalProduct,
  updateLocalProduct,
  updateLocalCustomer,
  deleteLocalProduct,
  compareProductsOrder,
  getSyncNetworkConfig,
  saveSyncNetworkConfig,
  listLocalTelegramOrders,
  updateLocalTelegramOrderStatus,
  type LocalCustomer,
  type LocalSale,
  type LocalTelegramOrder,
} from "@/lib/local-db";
import { pushLocalChangesToNetwork } from "@/lib/network-sync";
import { useActiveShift } from "@/lib/use-active-shift";
import { printReceipt } from "@/lib/receipt";
import { cn } from "@/lib/utils";
import { createSearchMatcher, matchPhone } from "@/lib/search-utils";
import {
  buildNasiyaSaleReceiptText,
  buildRegularSaleReceiptText,
  dispatchNasiyaSaleNotification,
  dispatchRegularSaleNotification,
  getCustomerTelegramChatId,
  loadNasiyaSettings,
  saveNasiyaSettings,
} from "@/lib/nasiya-notify";
import {
  enqueueAndSendTelegramMessage,
  flushNativePendingTelegramOrders,
  formatSaleReceiptMessage,
  getCustomerTelegramLink,
  getLocalCustomerTelegramLink,
  loadTelegramSettings,
  notifyBossTelegramEvent,
  sendTelegramDirectMessage,
} from "@/lib/telegram-service";
import { useFeatureFlags } from "@/lib/feature-settings";
import { playPosSound } from "@/lib/sound-fx";
import {
  getSavedThermalPrinter,
  hasNativeSmsPermission,
  isAndroidNativeApp,
  requestNativeSmsPermission,
  sendDeviceSms,
} from "@/lib/native-bridge";
import { ThermalPrinterDialog } from "@/components/pos/ThermalPrinterDialog";
import { TelegramOrdersDialog } from "@/components/pos/TelegramOrdersDialog";
import { CustomerTelegramLinkDialog } from "@/components/customers/CustomerTelegramLinkDialog";

const CameraBarcodeDialog = lazy(() =>
  import("@/components/pos/CameraBarcodeDialog").then((m) => ({
    default: m.CameraBarcodeDialog,
  }))
);

export const Route = createFileRoute("/_app/pos")({ component: POSPage });

export interface CartItem {
  product_id: string;
  name: string;
  category?: string | null;
  barcode?: string | null;
  unit?: string | null;
  quantity: number;
  available: number;
  sell_price: number;
  catalog_sell_price: number;
  cost_price: number;
  custom_total?: number;
}

interface HoldCart {
  id: string;
  label: string;
  createdAt: string;
  customerId: string;
  cart: CartItem[];
}

type CatalogScope = "all" | "pinned" | "sold" | "chart";

const HOLD_KEY = "savdopro_pos_hold_carts_v2";
const VIEW_MODE_KEY = "savdopro_pos_view_mode";

function loadHolds(): HoldCart[] {
  try {
    const raw = localStorage.getItem(HOLD_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHolds(list: HoldCart[]) {
  try {
    localStorage.setItem(HOLD_KEY, JSON.stringify(list));
  } catch {}
}

type CatalogProduct = Awaited<ReturnType<typeof getPOSCatalog>>[number];

function POSPage() {
  const qc = useQueryClient();
  const { user, profile } = useAuth();
  const features = useFeatureFlags();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [warehouseId, setWarehouseId] = useState<string>("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [scope, setScope] = useState<CatalogScope>("all");
  const [category, setCategory] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      return saved === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });

  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerId, setCustomerId] = useState<string>("");
  const [method, setMethod] = useState<"cash" | "click" | "split">("cash");
  const [discountType, setDiscountType] = useState<"amount" | "percent">("amount");
  const [discountInput, setDiscountInput] = useState("");
  const [paidInput, setPaidInput] = useState("");
  const [cashSplitInput, setCashSplitInput] = useState("");
  const [clickSplitInput, setClickSplitInput] = useState("");
  const [note, setNote] = useState("");
  const [promiseDate, setPromiseDate] = useState("");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const [holds, setHolds] = useState<HoldCart[]>(() => loadHolds());
  const [showHolds, setShowHolds] = useState(false);

  const [nasiyaSettingsOpen, setNasiyaSettingsOpen] = useState(false);
  const [eggPriceOpen, setEggPriceOpen] = useState(false);
  const [addProductOpen, setAddProductOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<CatalogProduct | null>(null);
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [botLinkCustomer, setBotLinkCustomer] = useState<{
    id: string;
    name: string;
    phone?: string | null;
  } | null>(null);
  const [botLinkTick, setBotLinkTick] = useState(0);
  const [orderOpen, setOrderOpen] = useState(false);
  const [zeroPriceConfirmOpen, setZeroPriceConfirmOpen] = useState(false);
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const [printerOpen, setPrinterOpen] = useState(false);
  const [tgOrdersOpen, setTgOrdersOpen] = useState(false);
  const [listeningVoice, setListeningVoice] = useState(false);
  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [workerNameInput, setWorkerNameInput] = useState("Muzaffar");
  const [branchLabelInput, setBranchLabelInput] = useState("Asosiy");
  const [activeWorkerName, setActiveWorkerName] = useState("Muzaffar");

  useEffect(() => {
    void getSyncNetworkConfig().then((cfg) => {
      setActiveWorkerName(cfg.workerName || "Muzaffar");
      setWorkerNameInput(cfg.workerName || "Muzaffar");
      setBranchLabelInput(cfg.branchLabel || "Asosiy");
    });
  }, []);

  const handleSaveWorkerProfile = async () => {
    const cleanName = workerNameInput.trim() || "Muzaffar";
    const cleanBranch = branchLabelInput.trim() || "Asosiy";
    const prevCfg = await getSyncNetworkConfig();
    const updated = await saveSyncNetworkConfig({
      workerName: cleanName,
      branchLabel: cleanBranch,
      enabled: prevCfg.enabled,
      mode: prevCfg.mode,
    });
    setActiveWorkerName(updated.workerName);
    setWorkerModalOpen(false);
    toast.success(`Sotuvchi saqlandi: ${updated.workerName}`);
    if (updated.enabled) {
      void pushLocalChangesToNetwork({ silent: true });
    }
  };
  const [autoSmsEnabled, setAutoSmsEnabled] = useState<boolean>(() => loadNasiyaSettings().smsEnabled);

  useEffect(() => {
    const syncSms = () => setAutoSmsEnabled(loadNasiyaSettings().smsEnabled);
    window.addEventListener("savdopro:nasiya-settings-changed", syncSms);
    return () => window.removeEventListener("savdopro:nasiya-settings-changed", syncSms);
  }, []);

  const toggleAutoSms = () => {
    const next = !autoSmsEnabled;
    if (next && isAndroidNativeApp() && !hasNativeSmsPermission()) {
      requestNativeSmsPermission();
    }
    saveNasiyaSettings({
      enabled: true,
      smsEnabled: next,
      smsProvider: "device_sms",
      autoSendOnSale: true,
      autoSendOnPayment: true,
      regularSalesEnabled: true,
      autoSendRegularSale: true,
    });
    setAutoSmsEnabled(next);
    toast.success(next ? "Avtomatik SIM-karta SMS yoqildi" : "Avtomatik SMS o'chirildi");
  };

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {}
  }, [viewMode]);

  const { data: warehouses } = useQuery({
    queryKey: ["warehouses"],
    queryFn: listLocalWarehouses,
  });

  const { data: branches } = useQuery({
    queryKey: ["branches"],
    queryFn: listLocalBranches,
  });

  const activeWarehouseId = warehouseId || warehouses?.[0]?.id || "";
  const activeWarehouse = useMemo(
    () => warehouses?.find((w) => w.id === activeWarehouseId) ?? warehouses?.[0],
    [warehouses, activeWarehouseId]
  );

  const activeBranchName = useMemo(() => {
    if (!activeWarehouse?.branch_id) return "Markaziy";
    return branches?.find((b) => b.id === activeWarehouse.branch_id)?.name ?? "Markaziy";
  }, [activeWarehouse, branches]);

  const { data: activeShift } = useActiveShift(activeWarehouseId || undefined);

  const { data: catalog = [], isLoading: stockLoading } = useQuery({
    queryKey: ["pos-catalog", activeWarehouseId],
    queryFn: () => getPOSCatalog(activeWarehouseId || undefined),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const { data: customerLastPrices = {} } = useQuery({
    queryKey: ["customer-last-prices", customerId],
    queryFn: () => getAllCustomerLastPrices(customerId),
    enabled: Boolean(customerId && customerId !== "walkin"),
  });

  const { data: lastCustomerOrder = null } = useQuery({
    queryKey: ["customer-last-sale", customerId],
    queryFn: () => getCustomerLastSale(customerId),
    enabled: Boolean(customerId && customerId !== "walkin"),
  });

  const { data: pendingTgOrders = [] } = useQuery({
    queryKey: ["telegram-orders", "pending"],
    queryFn: () => listLocalTelegramOrders("pending"),
  });

  useEffect(() => {
    const syncOrders = () => {
      void flushNativePendingTelegramOrders().then((n) => {
        if (n > 0) void qc.invalidateQueries({ queryKey: ["telegram-orders"] });
      });
    };
    syncOrders();
    const onNewOrder = (ev: Event) => {
      const ord = (ev as CustomEvent<LocalTelegramOrder>).detail;
      void qc.invalidateQueries({ queryKey: ["telegram-orders"] });
      playPosSound("alert");
      if (ord?.customer_name) {
        toast.info(`Yangi Telegram buyurtma: ${ord.customer_name}`, {
          action: {
            label: "Ko'rish",
            onClick: () => setTgOrdersOpen(true),
          },
        });
      }
    };
    window.addEventListener("savdopro:telegram-order", onNewOrder);
    window.addEventListener("focus", syncOrders);
    return () => {
      window.removeEventListener("savdopro:telegram-order", onNewOrder);
      window.removeEventListener("focus", syncOrders);
    };
  }, [qc]);

  const startVoiceSearch = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      toast.info("Bu qurilma/brauzerda ovozli qidiruv mavjud emas");
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = "uz-UZ";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListeningVoice(true);
      rec.onresult = (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
        const spoken = String(ev.results?.[0]?.[0]?.transcript || "").trim();
        if (spoken) {
          setSearch(spoken);
          toast.success(`Ovoz: "${spoken}"`);
        }
      };
      rec.onerror = () => {
        setListeningVoice(false);
        toast.info("Ovoz eshitilmadi yoki mikrofon ruxsati berilmagan");
      };
      rec.onend = () => setListeningVoice(false);
      rec.start();
    } catch {
      setListeningVoice(false);
      toast.info("Mikrofon ishga tushmadi");
    }
  };

  const handleCameraBarcodeDetected = (code: string) => {
    const clean = code.trim().toLowerCase();
    const match = catalog.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === clean) ||
        p.name.toLowerCase() === clean ||
        p.product_id === clean
    );
    if (match) {
      playPosSound("scan");
      addToCart(match, true);
      toast.success(`+1 ${match.name}`);
    } else {
      setSearch(code.trim());
      toast.info(`Kod qidiruvga qo'yildi: ${code.trim()}`);
    }
  };

  const handleAcceptTelegramOrder = async (ord: LocalTelegramOrder) => {
    const nextCart: CartItem[] = [];
    for (const it of ord.items) {
      const cat = catalog.find((c) => c.product_id === it.product_id);
      nextCart.push({
        product_id: it.product_id,
        name: cat?.name || it.product_name,
        category: cat?.category ?? null,
        barcode: cat?.barcode ?? null,
        unit: cat?.unit || it.unit,
        quantity: it.quantity,
        available: cat?.total ?? 0,
        sell_price: cat?.sell_price ?? it.sell_price,
        catalog_sell_price: cat?.sell_price ?? it.sell_price,
        cost_price: cat?.minCost ?? 0,
      });
    }
    setCustomerId(ord.customer_id);
    setCart(nextCart);
    await updateLocalTelegramOrderStatus(ord.id, "accepted");
    setTgOrdersOpen(false);
    const s = loadTelegramSettings();
    if (s.botToken && ord.telegram_chat_id) {
      void sendTelegramDirectMessage(
        s.botToken,
        ord.telegram_chat_id,
        `✅ Buyurtmangiz #${ord.id.slice(0, 6)} kassa tomonidan qabul qilindi va rasmiylashtirilmoqda!`
      );
    }
    toast.success(`${ord.customer_name} buyurtmasi savatga yuklandi!`);
  };

  const selectedCustomer = useMemo(
    () =>
      customerId && customerId !== "walkin"
        ? customers.find((c) => c.id === customerId) ?? null
        : null,
    [customers, customerId]
  );

  const categories = useMemo(
    () =>
      Array.from(
        new Set(catalog.map((s) => s.category).filter((c): c is string => Boolean(c)))
      ).sort(),
    [catalog]
  );

  const scopeCounts = useMemo(
    () => ({
      all: catalog.length,
      pinned: catalog.filter((s) => s.pinned).length,
      sold: catalog.filter((s) => (s.sold_qty ?? 0) > 0).length,
      chart: catalog.filter((s) => s.in_chart).length,
    }),
    [catalog]
  );

  const filtered = useMemo(() => {
    const q = deferredSearch.trim();
    const qLower = q.toLowerCase();
    const matcher = createSearchMatcher(q);
    return catalog
      .filter((s) => {
        if (scope === "pinned" && !s.pinned) return false;
        if (scope === "sold" && (s.sold_qty ?? 0) <= 0) return false;
        if (scope === "chart" && !s.in_chart) return false;
        if (category !== "all" && s.category !== category) return false;
        if (!q) return true;
        return (
          matcher(s.name) ||
          matcher(s.category) ||
          (s.barcode && s.barcode.toLowerCase().includes(qLower))
        );
      })
      .sort(compareProductsOrder);
  }, [catalog, scope, category, deferredSearch]);

  useEffect(() => {
    setVisibleLimit(60);
  }, [scope, category, deferredSearch, warehouseId]);

  const visibleProducts = useMemo(
    () => (deferredSearch.trim() ? filtered : filtered.slice(0, visibleLimit)),
    [filtered, visibleLimit, deferredSearch]
  );

  const quickProducts = useMemo(() => {
    const sorted = [...catalog].sort(compareProductsOrder);
    const pinnedFirst = sorted.filter((c) => c.pinned);
    if (pinnedFirst.length > 0) return pinnedFirst.slice(0, 16);
    return sorted.slice(0, 16);
  }, [catalog]);

  const addToCart = (item: CatalogProduct, silentSound = false) => {
    if (!silentSound) playPosSound("add");
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product_id === item.product_id);
      if (idx >= 0) {
        const next = [...prev];
        const cur = next[idx];
        next[idx] = {
          ...cur,
          quantity: roundQty(cur.quantity + 1),
          custom_total: undefined,
        };
        return next;
      }
      const rememberedPrice =
        Boolean(customerId && customerId !== "walkin") && customerLastPrices[item.product_id] !== undefined
          ? customerLastPrices[item.product_id]
          : item.sell_price;

      return [
        ...prev,
        {
          product_id: item.product_id,
          name: item.name,
          category: item.category,
          barcode: item.barcode,
          unit: getProductUnit(item.name, item.category, item.unit),
          quantity: 1,
          available: item.total,
          sell_price: rememberedPrice > 0 ? rememberedPrice : item.sell_price,
          catalog_sell_price: item.sell_price,
          cost_price: item.minCost,
        },
      ];
    });
  };

  const catalogRef = useRef(catalog);
  const addToCartRef = useRef(addToCart);
  catalogRef.current = catalog;
  addToCartRef.current = addToCart;

  // Sync barcode scanner input (USB/Bluetooth HID)
  useEffect(() => {
    let buffer = "";
    let lastTime = 0;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      const now = Date.now();
      if (now - lastTime > 120) buffer = "";
      lastTime = now;

      if (e.key === "Enter" && buffer.length >= 2) {
        const code = buffer.trim().toLowerCase();
        buffer = "";
        const match = catalogRef.current.find(
          (p) =>
            (p.barcode && p.barcode.toLowerCase() === code) ||
            p.name.toLowerCase() === code ||
            p.product_id === code
        );
        if (match) {
          playPosSound("scan");
          addToCartRef.current(match, true);
          toast.success(`+1 ${match.name}`);
        }
        return;
      }
      if (e.key.length === 1) buffer += e.key;
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const updateCartItem = (productId: string, patch: Partial<CartItem>) => {
    setCart((prev) =>
      prev
        .map((c) => (c.product_id === productId ? { ...c, ...patch } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const removeCartItem = (productId: string) => {
    setCart((prev) => prev.filter((c) => c.product_id !== productId));
  };

  const financials = useMemo(() => {
    return calculateSaleFinancials({
      items: cart.map((c) => ({
        product_id: c.product_id,
        quantity: c.quantity,
        sell_price: c.sell_price,
        cost_price: c.cost_price,
        custom_total: c.custom_total,
      })),
      discount_type: discountType,
      discount_value: safeNumber(discountInput, 0),
      payment_method: method,
      amount_paid_raw: paidInput,
      cash_paid_raw: cashSplitInput,
      click_paid_raw: clickSplitInput,
    });
  }, [cart, discountType, discountInput, method, paidInput, cashSplitInput, clickSplitInput]);

  const holdCurrentCart = () => {
    if (cart.length === 0) return;
    const custName = selectedCustomer?.name ?? "Mijoz tanlanmagan";
    const h: HoldCart = {
      id: newIdempotencyKey(),
      label: `${custName} (${cart.length} ta · ${fmtMoney(financials.total_sale)})`,
      createdAt: new Date().toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" }),
      customerId,
      cart,
    };
    const next = [h, ...holds].slice(0, 15);
    setHolds(next);
    saveHolds(next);
    setCart([]);
    setCustomerId("");
    setDiscountInput("");
    setPaidInput("");
    setCashSplitInput("");
    setClickSplitInput("");
    setNote("");
    toast.success("Savat vaqtincha saqlandi");
  };

  const restoreHold = (id: string) => {
    const h = holds.find((x) => x.id === id);
    if (!h) return;
    setCart(h.cart);
    setCustomerId(h.customerId && h.customerId !== "walkin" ? h.customerId : "");
    const next = holds.filter((x) => x.id !== id);
    setHolds(next);
    saveHolds(next);
    setShowHolds(false);
    toast.info("Saqlangan savat tiklandi");
  };

  const deleteHold = (id: string) => {
    const next = holds.filter((x) => x.id !== id);
    setHolds(next);
    saveHolds(next);
  };

  const [checkingOut, setCheckingOut] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<Parameters<typeof printReceipt>[0] | null>(null);

  const handleCheckout = async (allowZeroPrice = false) => {
    if (cart.length === 0) {
      toast.error("Savat bo'sh");
      return;
    }
    if (!selectedCustomer) {
      toast.error("Avval mijozni tanlang!", {
        description: "Mijozsiz sotuv taqiqlangan. Tepadan mijozni tanlang yoki + tugmasi bilan qo'shing.",
      });
      return;
    }
    const zeroItems = financials.lines.filter((l) => l.line_total <= 0);
    if (!allowZeroPrice && zeroItems.length > 0) {
      setZeroPriceConfirmOpen(true);
      return;
    }
    const targetWarehouse = activeWarehouseId || "default-warehouse";
    const idemp = newIdempotencyKey();
    setCheckingOut(true);

    try {
      const previousDebt = selectedCustomer.balance;

      const sale = await processLocalSale({
        branch_id: activeWarehouse?.branch_id ?? null,
        warehouse_id: targetWarehouse,
        customer_id: selectedCustomer.id,
        items: financials.lines.map((l) => ({
          product_id: l.product_id,
          quantity: l.quantity,
          sell_price: l.sell_price,
          total_price: l.line_total,
        })),
        subtotal: financials.subtotal,
        discount_amount: financials.discount_amount,
        total_sale: financials.total_sale,
        amount_paid: financials.amount_paid,
        payment_method: method,
        cash_paid: financials.cash_paid,
        click_paid: financials.click_paid,
        remaining_debt: financials.remaining_debt,
        user_id: user?.id ?? "local-owner",
        cashier_name: profile?.name ?? "Egasi",
        note: note.trim() || null,
        idempotency_key: idemp,
      });

      const methodLabel =
        method === "split"
          ? `Naqd (${fmtMoney(financials.cash_paid)}) + Click (${fmtMoney(financials.click_paid)})`
          : method === "cash"
            ? "Naqd"
            : "Click";

      const finalDebtAfterSale = previousDebt + financials.net_debt_delta;
      if (financials.remaining_debt > 0 && promiseDate) {
        await updateLocalCustomer(selectedCustomer.id, { debt_promise_date: promiseDate }).catch(() => null);
      }
      const lossItems = cart.filter((c) => c.cost_price > 0 && c.sell_price < c.cost_price);
      if (lossItems.length > 0) {
        notifyBossTelegramEvent("Tannarxdan arzon sotuv!", [
          `👤 Sotuvchi: ${activeWorkerName || profile?.name || "Kassir"}`,
          `🤝 Mijoz: ${selectedCustomer.name}`,
          ...lossItems.map((l) => `• ${l.name}: ${fmtMoney(l.sell_price)} (tannarx: ${fmtMoney(l.cost_price)})`),
        ]);
      }
      if (selectedCustomer.credit_limit > 0 && finalDebtAfterSale > selectedCustomer.credit_limit) {
        if (features.customersCreditLimitGuard) {
          playPosSound("alert");
        }
        notifyBossTelegramEvent("Mijoz qarz limitidan oshdi!", [
          `🤝 Mijoz: ${selectedCustomer.name}`,
          `💰 Yangi qarz: ${fmtMoney(finalDebtAfterSale)} (limit: ${fmtMoney(selectedCustomer.credit_limit)})`,
          `👤 Sotuvchi: ${activeWorkerName || profile?.name || "Kassir"}`,
        ]);
      }

      const receiptPayload: Parameters<typeof printReceipt>[0] = {
        shop: "SavdoPro",
        branch: activeBranchName,
        date: new Date(sale.created_at),
        cashier: profile?.name ?? "Egasi",
        customer: selectedCustomer.name,
        items: cart.map((c) => {
          const lineTotal = calculateLineTotal({
            product_id: c.product_id,
            quantity: c.quantity,
            sell_price: c.sell_price,
            custom_total: c.custom_total,
          });
          const unitPrice =
            c.quantity > 0 ? Math.round((lineTotal / c.quantity) * 100) / 100 : c.sell_price;
          return {
            name: c.name,
            qty: c.quantity,
            price: unitPrice,
            unit: c.unit || undefined,
          };
        }),
        subtotal: financials.subtotal,
        discount: financials.discount_amount > 0 ? financials.discount_amount : undefined,
        total: financials.total_sale,
        paid: financials.amount_paid,
        debt: financials.remaining_debt,
        method: methodLabel,
        receiptNo: sale.id.slice(0, 8),
      };
      setLastReceipt(receiptPayload);

      // Mijoz tanlangan bo'lsa: SIM-karta SMS (oflayn ham darhol!) va Telegram bot mustaqil ishlaydi
      let manualSmsUrlText: string | null = null;
      if (selectedCustomer) {
        const finalDebt = previousDebt + financials.net_debt_delta;
        const notifyItems = receiptPayload.items.map((i) => ({
          name: i.name,
          qty: i.qty,
          price: i.price,
        }));
        const curNasiyaSettings = loadNasiyaSettings();
        const nasiyaSaleData = {
          shopName: "SavdoPro",
          branchName: activeBranchName,
          cashierName: profile?.name ?? "Kassir",
          customerName: selectedCustomer.name,
          customerPhone: selectedCustomer.phone ?? undefined,
          customerTelegramChatId: getCustomerTelegramChatId(selectedCustomer.phone ?? undefined) || undefined,
          receiptNo: sale.id.slice(0, 8),
          items: notifyItems,
          totalSale: financials.total_sale,
          amountPaid: financials.amount_paid,
          previousDebt,
          newDebtAdded: financials.remaining_debt,
          finalDebt,
          paymentMethod: methodLabel,
          date: new Date(),
        };
        const regularSaleData = {
          shopName: "SavdoPro",
          branchName: activeBranchName,
          cashierName: profile?.name ?? "Kassir",
          customerName: selectedCustomer.name,
          customerPhone: selectedCustomer.phone ?? undefined,
          customerTelegramChatId: getCustomerTelegramChatId(selectedCustomer.phone ?? undefined) || undefined,
          receiptNo: sale.id.slice(0, 8),
          items: notifyItems,
          totalSale: financials.total_sale,
          amountPaid: financials.amount_paid,
          paymentMethod: methodLabel,
          currentDebtBalance: Math.max(0, finalDebt),
          date: new Date(),
        };

        manualSmsUrlText =
          financials.remaining_debt > 0
            ? buildNasiyaSaleReceiptText(nasiyaSaleData, { channel: "sms", settings: curNasiyaSettings })
            : buildRegularSaleReceiptText(regularSaleData, { channel: "sms", settings: curNasiyaSettings });

        if (curNasiyaSettings.smsEnabled && !selectedCustomer.phone) {
          toast.warning("Mijozning telefon raqami kiritilmagani uchun SMS yuborilmadi");
        }

        // 1. SIM-karta SMS va Nasiya/Regular bildirishnoma (Telegram tarmoq so'rovini kutmasdan darhol ishga tushadi!)
        if (financials.remaining_debt > 0) {
          void dispatchNasiyaSaleNotification({ ...nasiyaSaleData, skipTelegram: true }).then((res) => {
            if (res.sms) {
              if (res.smsMode === "sms_app") {
                toast.info("SMS ilovasi ochildi — Yuborish tugmasini bosing");
              } else {
                toast.info("SIM-kartadan qarz SMS jo'natilmoqda...");
              }
            } else if (curNasiyaSettings.smsEnabled && selectedCustomer.phone && res.errors?.length) {
              toast.error(`SMS xatosi: ${res.errors.join(", ")}`);
            }
          });
        } else {
          void dispatchRegularSaleNotification({ ...regularSaleData, skipTelegram: true }).then((res) => {
            if (res.sms) {
              if (res.smsMode === "sms_app") {
                toast.info("SMS ilovasi ochildi — Yuborish tugmasini bosing");
              } else {
                toast.info("SIM-kartadan xarid SMS jo'natilmoqda...");
              }
            } else if (curNasiyaSettings.smsEnabled && selectedCustomer.phone && res.errors?.length) {
              toast.error(`SMS xatosi: ${res.errors.join(", ")}`);
            }
          });
        }

        // 2. Shaxsiy Telegram Botga chek yuborish (mustaqil, SMSni hech qachon bloklamaydi!)
        void (async () => {
          try {
            const tgCfg = loadTelegramSettings();
            if (tgCfg.autoSendSale === false) return;
            const tgLink = await getCustomerTelegramLink(selectedCustomer.id);
            if (tgLink.linkStatus === "linked" && tgLink.telegramChatId) {
              const tgMsg = formatSaleReceiptMessage({
                saleNumber: sale.id.slice(0, 8),
                date: new Date(),
                items: receiptPayload.items.map((i) => ({
                  name: i.name,
                  quantity: i.qty,
                  unitPrice: i.price,
                  unit: i.unit || "dona",
                  lineTotal: Math.round(i.qty * i.price),
                })),
                saleTotal: financials.total_sale,
                salePaid: financials.amount_paid,
                saleDebt: financials.remaining_debt,
                previousBalance: previousDebt,
                newDebt: financials.remaining_debt,
                currentBalance: finalDebt,
                paymentMethod: methodLabel,
                splitCash: financials.cash_paid,
                splitClick: financials.click_paid,
                discountAmount: financials.discount_amount,
                cashierName: profile?.name ?? "Kassir",
                branchName: activeBranchName,
                note: note.trim() || undefined,
              });
              await enqueueAndSendTelegramMessage({
                customerId: selectedCustomer.id,
                customerName: selectedCustomer.name,
                saleId: sale.id,
                eventType: "sale",
                telegramChatId: tgLink.telegramChatId,
                formattedText: tgMsg,
                idempotencyKey: `sale-${sale.id}`,
              });
            }
          } catch (tgErr) {
            console.warn("POS Telegram send error:", tgErr);
          }
        })();
      }

      const smsTargetPhone = selectedCustomer?.phone;
      playPosSound("checkout");
      if (features.posAutoPrintOnSale) {
        void printReceipt(receiptPayload);
      }
      toast.success("Sotuv yakunlandi!", {
        description:
          financials.remaining_debt > 0
            ? `Jami: ${fmtMoney(financials.total_sale)} · Qarz: ${fmtMoney(financials.remaining_debt)}`
            : `Jami: ${fmtMoney(financials.total_sale)} · To'liq to'landi`,
        action:
          manualSmsUrlText && smsTargetPhone && !autoSmsEnabled
            ? {
                label: "SMS yuborish",
                onClick: () => {
                  sendDeviceSms(smsTargetPhone, manualSmsUrlText!, false);
                },
              }
            : {
                label: "Chek",
                onClick: () => printReceipt(receiptPayload),
              },
      });

      setCart([]);
      setCustomerId("");
      setDiscountInput("");
      setPaidInput("");
      setCashSplitInput("");
      setClickSplitInput("");
      setNote("");
      setPromiseDate("");
      setMobileCartOpen(false);
      await qc.invalidateQueries();
    } catch (err) {
      toast.error((err as Error).message || "Sotuvni saqlashda xatolik");
    } finally {
      setCheckingOut(false);
    }
  };

  const handleTogglePin = async (item: CatalogProduct) => {
    try {
      await updateLocalProduct(item.product_id, { pinned: !item.pinned });
      await qc.invalidateQueries({ queryKey: ["pos-catalog"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(
        !item.pinned ? `⭐ ${item.name} belgilandi` : `${item.name} belgisidan olindi`,
        { duration: 1300 }
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleSaveLinePriceToCatalog = async (item: CartItem, explicitPrice?: number) => {
    try {
      const targetPrice = Math.max(0, Math.round(explicitPrice ?? item.sell_price));
      await updateLocalProduct(item.product_id, { sell_price: targetPrice });
      setCart((prev) =>
        prev.map((c) =>
          c.product_id === item.product_id
            ? { ...c, sell_price: targetPrice, catalog_sell_price: targetPrice, custom_total: undefined }
            : c
        )
      );
      await qc.invalidateQueries({ queryKey: ["pos-catalog"] });
      await qc.invalidateQueries({ queryKey: ["pricelist-overrides"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      await qc.invalidateQueries({ queryKey: ["customer-last-prices"] });
      void pushLocalChangesToNetwork({ silent: true });
      toast.success(`"${item.name}" asosiy narxi ${fmtMoney(targetPrice)} qilib saqlandi`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleLoadLastOrder = () => {
    if (!lastCustomerOrder?.items?.length) return;
    const catById = new Map(catalog.map((p) => [p.product_id, p]));
    const loaded: CartItem[] = [];
    for (const it of lastCustomerOrder.items) {
      const cat = catById.get(it.product_id);
      const qty = roundQty(it.quantity);
      if (qty <= 0) continue;
      const sellP = cat ? (customerLastPrices[cat.product_id] ?? cat.sell_price) : it.sell_price;
      loaded.push({
        product_id: it.product_id,
        name: cat?.name ?? it.product_name,
        category: cat?.category ?? it.category ?? null,
        barcode: cat?.barcode ?? null,
        unit: cat?.unit ?? it.unit ?? null,
        quantity: qty,
        available: cat?.total ?? 0,
        sell_price: sellP > 0 ? sellP : it.sell_price,
        catalog_sell_price: cat?.sell_price ?? it.sell_price,
        cost_price: cat?.minCost ?? it.cost_price ?? 0,
      });
    }
    if (loaded.length > 0) {
      setCart(loaded);
      toast.success(`O'tgan safargi zakazdan ${loaded.length} xil mahsulot savatga tushdi!`);
    }
  };

  const itemCount = useMemo(
    () => Math.round(cart.reduce((s, c) => s + c.quantity, 0) * 100) / 100,
    [cart]
  );

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <PageHeader
        title="Tez Kassa (Mustaqil)"
        description="Cheksiz miqdor, erkin narx va oflayn hisob-kitob"
        action={
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button
              size="sm"
              onClick={() => setAddProductOpen(true)}
              className="gap-1.5 bg-primary hover:bg-primary/90 text-xs font-semibold h-8 px-2.5"
            >
              <PackagePlus className="h-3.5 w-3.5" />
              <span>+ Yangi</span>
            </Button>
            {features.posEggDailyPrice && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEggPriceOpen(true)}
                className="border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 gap-1.5 text-xs font-semibold h-8 px-2.5"
              >
                <Egg className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tuxum narxi</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setWorkerModalOpen(true)}
              className="border-sky-500/40 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20 gap-1.5 text-xs font-semibold h-8 px-2.5"
              title="Sotuvchi ismini kiritish / almashtirish"
            >
              <User className="h-3.5 w-3.5" />
              <span className="max-w-[90px] truncate">{activeWorkerName}</span>
              <Edit3 className="h-3 w-3 opacity-75" />
            </Button>
            {features.posTelegramOrders && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setTgOrdersOpen(true)}
                className={cn(
                  "gap-1 text-xs h-8 px-2.5",
                  pendingTgOrders.length > 0
                    ? "border-sky-500/60 bg-sky-500/15 text-sky-300"
                    : "text-muted-foreground"
                )}
                title="Telegramdan kelgan buyurtmalar"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Zakaz</span>
                {pendingTgOrders.length > 0 && (
                  <Badge className="bg-sky-500 text-white font-mono text-[10px] px-1">
                    {pendingTgOrders.length}
                  </Badge>
                )}
              </Button>
            )}
            {features.posBluetoothPrinter && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPrinterOpen(true)}
                className={cn(
                  "gap-1 text-xs h-8 px-2.5",
                  getSavedThermalPrinter()?.address && "border-emerald-500/40 text-emerald-400"
                )}
                title="Bluetooth Termoprinter (58mm/80mm)"
              >
                <Bluetooth className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Printer</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNasiyaSettingsOpen(true)}
              className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 gap-1 text-xs h-8 px-2.5"
              title="Nasiya & Telegram sozlamalari"
            >
              <Bell className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Xabarnoma</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExpenseOpen(true)}
              className="border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 gap-1 text-xs font-semibold h-8 px-2.5"
              title="Tez rasxod (benzin, gaz, remont, shaxsiy) yozish"
            >
              <Receipt className="h-3.5 w-3.5" />
              <span>Rasxod</span>
            </Button>
            {lastReceipt && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => printReceipt(lastReceipt)}
                className="gap-1 text-xs h-8 px-2.5"
                title="Oxirgi chekni chop etish"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Oxirgi chek</span>
              </Button>
            )}
            {warehouses && warehouses.length > 1 && (
              <Select value={activeWarehouseId} onValueChange={setWarehouseId}>
                <SelectTrigger className="w-[140px] sm:w-[170px] h-8 text-xs">
                  <SelectValue placeholder="Sklad" />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {features.posHoldCarts && holds.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowHolds((v) => !v)}
                className="relative h-8 px-2.5 text-xs"
              >
                <PauseCircle className="h-3.5 w-3.5 sm:mr-1" />
                <span className="hidden sm:inline">Saqlangan</span>
                <Badge className="ml-1 bg-amber-500/20 text-amber-400 border-amber-500/40 font-mono text-[10px] px-1">
                  {holds.length}
                </Badge>
              </Button>
            )}
          </div>
        }
      />

      {features.posHoldCarts && showHolds && holds.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-amber-400">
              Saqlangan savatlar ({holds.length})
            </span>
            <button
              onClick={() => setShowHolds(false)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {holds.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-1 rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              >
                <button
                  onClick={() => restoreHold(h.id)}
                  className="font-medium hover:text-primary"
                >
                  {h.label} · {h.createdAt}
                </button>
                <button
                  onClick={() => deleteHold(h.id)}
                  className="text-muted-foreground hover:text-destructive ml-1"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_420px] xl:grid-cols-[1fr_450px] min-w-0">
        {/* Left: Product catalog */}
        <div className="flex flex-col gap-2.5 min-w-0">
          {/* Unassigned legacy sales alert */}
          <UnassignedSalesRepair compact />

          {/* Prominent Mandatory Customer Selector directly on POS main screen */}
          <div
            className={cn(
              "rounded-xl border p-2.5 transition-colors",
              selectedCustomer
                ? "border-emerald-500/40 bg-emerald-500/5"
                : "border-amber-500/60 bg-amber-500/10"
            )}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span
                className={cn(
                  "text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5",
                  selectedCustomer ? "text-emerald-400" : "text-amber-400"
                )}
              >
                <User className="h-3.5 w-3.5 shrink-0" />
                {selectedCustomer ? "Tanlangan mijoz" : "Mijozni tanlang (majburiy)"}
              </span>
              {selectedCustomer ? (
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {selectedCustomer.balance > 0
                    ? `Eski qarz: ${fmtMoney(selectedCustomer.balance)}`
                    : selectedCustomer.balance < 0
                      ? `Avans: ${fmtMoney(Math.abs(selectedCustomer.balance))}`
                      : "Qarzi yo'q"}
                </span>
              ) : (
                <span className="text-[11px] font-medium text-amber-300">
                  Mijozsiz sotuv taqiqlangan
                </span>
              )}
            </div>
            <CustomerSearch
              customers={customers}
              value={customerId}
              onChange={setCustomerId}
              onAddNew={() => setAddCustomerOpen(true)}
              onBotLink={(c) => setBotLinkCustomer(c)}
              botLinkTick={botLinkTick}
            />
          </div>

          {/* Search + grid/list switch */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                ref={searchInputRef}
                placeholder="Qidirish (nom, kategoriya, shtrix-kod)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 pr-20 h-10 bg-card/80 text-sm"
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="p-1.5 text-muted-foreground hover:text-foreground"
                    title="Tozalash"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                {features.posVoiceSearch && (
                  <button
                    type="button"
                    onClick={startVoiceSearch}
                    className={cn(
                      "p-1.5 rounded-md hover:bg-accent transition-colors",
                      listeningVoice ? "text-rose-400 animate-pulse" : "text-muted-foreground hover:text-primary"
                    )}
                    title="Ovozli qidiruv"
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                )}
                {features.posCameraBarcode && (
                  <button
                    type="button"
                    onClick={() => setCameraScanOpen(true)}
                    className="p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-accent transition-colors"
                    title="Kamera shtrix-kod skaneri"
                  >
                    <ScanBarcode className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            {features.customersAutoSms && (
              <Button
                type="button"
                variant={autoSmsEnabled ? "default" : "outline"}
                size="sm"
                onClick={toggleAutoSms}
                className={cn(
                  "h-10 px-2.5 gap-1 shrink-0 text-xs font-medium",
                  autoSmsEnabled && "bg-emerald-600 hover:bg-emerald-700 text-white"
                )}
                title={autoSmsEnabled ? "Avtomatik SIM-karta SMS yoqilgan (o'chirish uchun bosing)" : "Avtomatik SIM-karta SMS o'chirilgan (yoqish uchun bosing)"}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{autoSmsEnabled ? "SMS: ON" : "SMS: OFF"}</span>
              </Button>
            )}
            {features.posProductReorder && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOrderOpen(true)}
                className="h-10 px-2.5 gap-1 shrink-0 text-xs font-medium"
                title="Mahsulotlar ketma-ketligini qotirish"
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline">Tartib</span>
              </Button>
            )}
            <div className="flex items-center rounded-lg border bg-card p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={cn(
                  "p-1.5 rounded-md transition-colors",
                  viewMode === "grid"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                title="Katak ko'rinishi"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={cn(
                  "p-1.5 rounded-md transition-colors",
                  viewMode === "list"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                title="Ro'yxat ko'rinishi"
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scope tabs: Barchasi | ⭐ Belgilangan | 🔥 Sotilgan | 📊 Grafik */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            {(
              [
                { id: "all", label: "Barchasi", count: scopeCounts.all, icon: Layers },
                { id: "pinned", label: "Belgilangan", count: scopeCounts.pinned, icon: Star },
                { id: "sold", label: "Sotilganlar", count: scopeCounts.sold, icon: Flame },
                { id: "chart", label: "Grafikdagilar", count: scopeCounts.chart, icon: BarChart3 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = scope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScope(tab.id)}
                  className={cn(
                    "shrink-0 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all",
                    active
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border/70 bg-card/70 text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      "font-mono text-[10px] px-1 rounded",
                      active ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Quick tap row */}
          {!search && quickProducts.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 scrollbar-none">
              <span className="text-[11px] text-amber-400 shrink-0 font-semibold flex items-center gap-1">
                ⚡ Tezkor:
              </span>
              {quickProducts.map((item) => (
                <button
                  key={`quick-${item.product_id}`}
                  type="button"
                  onClick={() => {
                    addToCart(item);
                    toast.success(`+1 ${item.name}`, { duration: 1000 });
                  }}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-card hover:bg-primary/15 border border-border/60 hover:border-primary/40 text-xs flex items-center gap-1.5 active:scale-95 transition-all"
                >
                  {item.pinned && <Star className="h-3 w-3 text-amber-400 fill-amber-400 shrink-0" />}
                  <span className="truncate max-w-[115px] font-medium">{item.name}</span>
                  <span className="text-[10px] text-primary font-mono font-bold">
                    {fmtMoney(item.sell_price)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Category filter chips */}
          {categories.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
              <button
                type="button"
                onClick={() => setCategory("all")}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-150",
                  category === "all"
                    ? "border-primary/50 bg-primary/15 text-primary font-semibold"
                    : "border-border/60 bg-card/60 text-muted-foreground hover:text-foreground"
                )}
              >
                Hamma toifa · {catalog.length}
              </button>
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className={cn(
                    "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-150",
                    category === c
                      ? "border-primary/50 bg-primary/15 text-primary font-semibold"
                      : "border-border/60 bg-card/60 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          {/* Product Grid or List — NEVER overflow horizontally; extra bottom padding on mobile so floating cart bar never covers the last row */}
          <div className={cn("min-w-0", cart.length > 0 ? "pb-28 lg:pb-0" : "pb-4 lg:pb-0")}>
            {stockLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-28 rounded-xl bg-muted/40 animate-pulse" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed p-10 text-center space-y-3 bg-card/40">
                <ShoppingBag className="mx-auto h-9 w-9 text-muted-foreground opacity-40" />
                <div className="text-sm font-medium text-muted-foreground">
                  {search ? `"${search}" bo'yicha mahsulot topilmadi` : "Bu bo'limda mahsulot yo'q"}
                </div>
                <Button size="sm" onClick={() => setAddProductOpen(true)} className="gap-1.5">
                  <PackagePlus className="h-4 w-4" />
                  <span>{search ? `"${search}" mahsulotini qo'shish` : "Yangi mahsulot qo'shish"}</span>
                </Button>
              </div>
            ) : viewMode === "grid" ? (
              <div className="space-y-3">
              <div className={cn("pos-products-grid", features.compactMode && "gap-1.5")}>
                {visibleProducts.map((item) => {
                  const inCart = cart.find((c) => c.product_id === item.product_id);
                  const unit = getProductUnit(item.name, item.category, item.unit);
                  const priceToShow =
                    Boolean(customerId && customerId !== "walkin") && customerLastPrices[item.product_id] !== undefined
                      ? customerLastPrices[item.product_id]
                      : item.sell_price;

                  return (
                    <div
                      key={item.product_id}
                      className={cn(
                        "group relative flex flex-col justify-between rounded-xl border transition-all select-none min-w-0",
                        features.compactMode ? "p-1.5" : "p-2.5",
                        inCart
                          ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                          : "border-border/80 bg-card hover:border-primary/50"
                      )}
                    >
                      {/* Card header: category / pin / edit */}
                      <div className="flex items-start justify-between gap-1 mb-1">
                        <span className="text-[10px] font-medium text-muted-foreground truncate max-w-[70%]">
                          {item.category || unit}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleTogglePin(item);
                            }}
                            className={cn(
                              "p-1 rounded hover:bg-muted transition-colors",
                              item.pinned ? "text-amber-400" : "text-muted-foreground/50 hover:text-amber-400"
                            )}
                            title={item.pinned ? "Belgilangandan olish" : "Belgilash ⭐"}
                          >
                            <Star className={cn("h-3.5 w-3.5", item.pinned && "fill-amber-400")} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingProduct(item);
                            }}
                            className="p-1 rounded text-muted-foreground/60 hover:text-primary hover:bg-muted transition-colors"
                            title="Narx va ma'lumotni tahrirlash"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Main clickable tap area */}
                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className="text-left flex-1 flex flex-col justify-between gap-1.5 min-w-0 active:scale-[0.98]"
                      >
                        {item.image_url && (
                          <img
                            src={item.image_url}
                            alt={item.name}
                            className="h-28 w-full rounded-lg object-contain bg-white/95 dark:bg-slate-900/75 p-1 border border-border/60"
                          />
                        )}
                        <div className="font-semibold text-[13px] leading-snug line-clamp-2 break-words">
                          {item.name}
                        </div>

                        <div className="flex items-end justify-between gap-1 pt-1 border-t border-border/40">
                          <div className="min-w-0">
                            <div
                              className={cn(
                                "font-mono text-xs sm:text-sm font-bold truncate",
                                priceToShow <= 0 ? "text-amber-400" : "text-primary"
                              )}
                            >
                              {priceToShow <= 0 ? "Narx: 0 (yozing)" : fmtMoney(priceToShow)}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono flex items-center gap-1">
                              <span>
                                {item.total > 0
                                  ? `${fmtNum(item.total)} ${unit}`
                                  : item.total < 0
                                    ? `${fmtNum(item.total)} ${unit}`
                                    : "Cheksiz"}
                              </span>
                              {(item.sold_qty ?? 0) > 0 && (
                                <span className="text-emerald-400">· {fmtNum(item.sold_qty)} sot</span>
                              )}
                            </div>
                          </div>

                          {inCart ? (
                            <span className="shrink-0 rounded-full bg-primary text-primary-foreground font-mono text-[11px] font-bold px-2 py-0.5">
                              {fmtNum(inCart.quantity)}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-lg bg-primary/15 text-primary p-1">
                              <Plus className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
              {!deferredSearch.trim() && filtered.length > visibleProducts.length && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setVisibleLimit((v) => v + 60)}
                  >
                    Yana ko'rsatish ({filtered.length - visibleProducts.length} ta qoldi)
                  </Button>
                </div>
              )}
              </div>
            ) : (
              <div className="space-y-3">
              <div className="pos-products-list">
                {visibleProducts.map((item) => {
                  const inCart = cart.find((c) => c.product_id === item.product_id);
                  const unit = getProductUnit(item.name, item.category, item.unit);
                  const priceToShow =
                    Boolean(customerId && customerId !== "walkin") && customerLastPrices[item.product_id] !== undefined
                      ? customerLastPrices[item.product_id]
                      : item.sell_price;

                  return (
                    <div
                      key={item.product_id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-all min-w-0",
                        inCart ? "border-primary bg-primary/10" : "border-border bg-card"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void handleTogglePin(item)}
                        className={cn(
                          "p-1.5 rounded-lg hover:bg-muted shrink-0",
                          item.pinned ? "text-amber-400" : "text-muted-foreground/40"
                        )}
                      >
                        <Star className={cn("h-4 w-4", item.pinned && "fill-amber-400")} />
                      </button>

                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                      >
                        {item.image_url && (
                          <img
                            src={item.image_url}
                            alt={item.name}
                            className="h-12 w-12 rounded-lg object-contain bg-white/95 dark:bg-slate-900/75 p-0.5 border border-border/60 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-sm truncate">{item.name}</div>
                          <div className="text-[11px] text-muted-foreground flex items-center gap-2 font-mono">
                            <span>{item.category || unit}</span>
                            <span>·</span>
                            <span>{item.total > 0 ? `${fmtNum(item.total)} ${unit}` : "Cheksiz"}</span>
                            {(item.sold_qty ?? 0) > 0 && (
                              <span className="text-emerald-400">· Sotildi: {fmtNum(item.sold_qty)}</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingProduct(item)}
                          className="text-right px-2 py-1 rounded-lg hover:bg-muted transition-colors"
                          title="Narxni o'zgartirish"
                        >
                          <div
                            className={cn(
                              "font-mono text-sm font-bold",
                              priceToShow <= 0 ? "text-amber-400" : "text-primary"
                            )}
                          >
                            {priceToShow <= 0 ? "Narx: 0 (yozing)" : fmtMoney(priceToShow)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">✏️ tahrirlash</div>
                        </button>
                        <Button
                          size="sm"
                          variant={inCart ? "default" : "outline"}
                          className="h-8 w-8 p-0 shrink-0"
                          onClick={() => addToCart(item)}
                        >
                          {inCart ? (
                            <span className="font-mono text-xs font-bold">{fmtNum(inCart.quantity)}</span>
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!deferredSearch.trim() && filtered.length > visibleProducts.length && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setVisibleLimit((v) => v + 60)}
                  >
                    Yana ko'rsatish ({filtered.length - visibleProducts.length} ta qoldi)
                  </Button>
                </div>
              )}
              </div>
            )}
          </div>
        </div>

        {/* Desktop Cart */}
        <div className="hidden lg:block sticky top-4 h-fit">
          <CartPanel
            cart={cart}
            customers={customers}
            customerId={customerId}
            setCustomerId={setCustomerId}
            selectedCustomer={selectedCustomer}
            customerLastPrices={customerLastPrices}
            method={method}
            setMethod={setMethod}
            discountType={discountType}
            setDiscountType={setDiscountType}
            discountInput={discountInput}
            setDiscountInput={setDiscountInput}
            paidInput={paidInput}
            setPaidInput={setPaidInput}
            cashSplitInput={cashSplitInput}
            setCashSplitInput={setCashSplitInput}
            clickSplitInput={clickSplitInput}
            setClickSplitInput={setClickSplitInput}
            note={note}
            setNote={setNote}
            promiseDate={promiseDate}
            setPromiseDate={setPromiseDate}
            financials={financials}
            updateCartItem={updateCartItem}
            removeCartItem={removeCartItem}
            onSaveLinePrice={handleSaveLinePriceToCatalog}
            onClear={() => setCart([])}
            onHold={holdCurrentCart}
            onSubmit={() => void handleCheckout(false)}
            onOpenAddCustomer={() => setAddCustomerOpen(true)}
            onOpenBotLink={(c) => setBotLinkCustomer(c)}
            botLinkTick={botLinkTick}
            isSubmitting={checkingOut}
            activeShift={activeShift}
            lastCustomerOrder={lastCustomerOrder}
            onLoadLastOrder={handleLoadLastOrder}
            allowHold={features.posHoldCarts}
            allowLastOrder={features.posLastOrderRepeat}
            creditLimitGuard={features.customersCreditLimitGuard}
          />
        </div>
      </div>

      {/* Mobile floating cart trigger bar */}
      {cart.length > 0 && (
        <div className="lg:hidden fixed bottom-[calc(4.4rem+env(safe-area-inset-bottom))] left-3 right-3 z-30">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="w-full flex items-center justify-between rounded-2xl bg-primary text-primary-foreground px-4 py-3 shadow-xl shadow-primary/30 active:scale-[0.99] transition-transform"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-xl bg-primary-foreground/20 flex items-center justify-center font-mono font-bold text-sm">
                {itemCount}
              </div>
              <div className="text-left min-w-0">
                <div className="text-xs font-medium opacity-90">Savatni ko'rish</div>
                <div className={cn("text-[11px] truncate", selectedCustomer ? "opacity-85" : "font-semibold text-amber-200")}>
                  {selectedCustomer ? selectedCustomer.name : "⚠️ Mijoz tanlanmagan"}
                </div>
              </div>
            </div>
            <div className="text-right font-mono font-bold text-base shrink-0">
              {fmtMoney(financials.total_sale)}
            </div>
          </button>
        </div>
      )}

      {/* Mobile full-screen cart sheet */}
      <Sheet open={mobileCartOpen} onOpenChange={setMobileCartOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-full sm:max-w-md p-0 overflow-y-auto overflow-x-hidden touch-pan-y"
        >
          <SheetTitle className="sr-only">Savat</SheetTitle>
          <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-card px-3 py-2.5 safe-top">
            <Button variant="ghost" size="sm" onClick={() => setMobileCartOpen(false)} className="h-8 px-2 text-xs">
              <ArrowLeft className="h-4 w-4 mr-1" /> Orqaga
            </Button>
            <span className="font-semibold text-sm">Savat · {cart.length} xil</span>
          </div>
          <div className="p-2.5 pb-8 safe-bottom min-w-0">
            <CartPanel
              isMobileSheet
              cart={cart}
              customers={customers}
              customerId={customerId}
              setCustomerId={setCustomerId}
              selectedCustomer={selectedCustomer}
              customerLastPrices={customerLastPrices}
              method={method}
              setMethod={setMethod}
              discountType={discountType}
              setDiscountType={setDiscountType}
              discountInput={discountInput}
              setDiscountInput={setDiscountInput}
              paidInput={paidInput}
              setPaidInput={setPaidInput}
              cashSplitInput={cashSplitInput}
              setCashSplitInput={setCashSplitInput}
              clickSplitInput={clickSplitInput}
              setClickSplitInput={setClickSplitInput}
              note={note}
              setNote={setNote}
              promiseDate={promiseDate}
              setPromiseDate={setPromiseDate}
              financials={financials}
              updateCartItem={updateCartItem}
              removeCartItem={removeCartItem}
              onSaveLinePrice={handleSaveLinePriceToCatalog}
              onClear={() => setCart([])}
              onHold={holdCurrentCart}
              onSubmit={() => void handleCheckout(false)}
              onOpenAddCustomer={() => setAddCustomerOpen(true)}
              onOpenBotLink={(c) => setBotLinkCustomer(c)}
              botLinkTick={botLinkTick}
              isSubmitting={checkingOut}
              activeShift={activeShift}
              lastCustomerOrder={lastCustomerOrder}
              onLoadLastOrder={handleLoadLastOrder}
              allowHold={features.posHoldCarts}
              allowLastOrder={features.posLastOrderRepeat}
              creditLimitGuard={features.customersCreditLimitGuard}
            />
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={zeroPriceConfirmOpen} onOpenChange={setZeroPriceConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Diqqat: 0 so'mlik mahsulot bor!</AlertDialogTitle>
            <AlertDialogDescription>
              Quyidagi mahsulot(lar)ga sotuv narxi kiritilmagan (0 so'm):{" "}
              <span className="font-semibold text-foreground">
                {cart
                  .filter((c) => c.sell_price <= 0 && (c.custom_total ?? 0) <= 0)
                  .map((c) => c.name)
                  .join(", ")}
              </span>
              . Shunga qaramay sotuvni yakunlaysizmi yoki qaytib narx kiritasizmi?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Orqaga (Narx kiritaman)</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setZeroPriceConfirmOpen(false);
                void handleCheckout(true);
              }}
              className="bg-amber-600 text-white hover:bg-amber-700"
            >
              Baribir 0 so'm bilan sotish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={workerModalOpen} onOpenChange={setWorkerModalOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Sotuvchi va Filial</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs">Sotuvchi ismi (Veb-saytda ko'rinadi)</Label>
              <Input
                value={workerNameInput}
                onChange={(e) => setWorkerNameInput(e.target.value)}
                placeholder="Masalan: Jamshid"
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Filial / Joy nomi</Label>
              <Input
                value={branchLabelInput}
                onChange={(e) => setBranchLabelInput(e.target.value)}
                placeholder="Masalan: Asosiy do'kon"
                className="h-9 text-sm"
              />
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Internet bo'lmasa ham sotuvlar telefonda saqlanadi. Internetga ulangan zahoti barcha sotuvlar shu ism ostida kompyuter veb-paneliga avtomatik yuboriladi.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setWorkerModalOpen(false)}>
              Bekor
            </Button>
            <Button type="button" onClick={() => void handleSaveWorkerProfile()}>
              Saqlash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NasiyaSettingsDialog open={nasiyaSettingsOpen} onOpenChange={setNasiyaSettingsOpen} />
      {features.posEggDailyPrice && (
        <DailyEggPriceDialog open={eggPriceOpen} onOpenChange={setEggPriceOpen} products={catalog} />
      )}

      <QuickAddProductDialog
        open={addProductOpen}
        onOpenChange={setAddProductOpen}
        defaultName={search.trim()}
        categories={categories}
        warehouseId={activeWarehouseId}
        onCreated={async (prod, addImmediately) => {
          await qc.invalidateQueries({ queryKey: ["pos-catalog"] });
          await qc.invalidateQueries({ queryKey: ["products"] });
          await qc.invalidateQueries({ queryKey: ["pricelist-overrides"] });
          if (addImmediately) {
            addToCart({
              product_id: prod.id,
              name: prod.name,
              category: prod.category,
              barcode: prod.barcode,
              unit: prod.unit,
              total: prod.stock_qty,
              sold_qty: 0,
              minCost: prod.cost_price,
              totalValue: prod.stock_qty * prod.cost_price,
              sell_price: prod.sell_price,
              pinned: prod.pinned,
              in_chart: prod.in_chart,
            });
          }
          setSearch("");
        }}
      />

      <QuickEditProductDialog
        product={editingProduct}
        categories={categories}
        onClose={() => setEditingProduct(null)}
        onDeleted={async (deletedId) => {
          setCart((prev) => prev.filter((c) => c.product_id !== deletedId));
          await qc.invalidateQueries();
        }}
        onUpdated={async (updated) => {
          setCart((prev) =>
            prev.map((c) =>
              c.product_id === updated.id
                ? {
                    ...c,
                    name: updated.name,
                    sell_price: updated.sell_price,
                    catalog_sell_price: updated.sell_price,
                    cost_price: updated.cost_price,
                    custom_total: undefined,
                  }
                : c
            )
          );
          await qc.invalidateQueries({ queryKey: ["pos-catalog"] });
          await qc.invalidateQueries({ queryKey: ["products"] });
          await qc.invalidateQueries({ queryKey: ["pricelist-overrides"] });
        }}
      />

      {features.posProductReorder && (
        <ProductOrderDialog open={orderOpen} onOpenChange={setOrderOpen} />
      )}

      {features.posBluetoothPrinter && (
        <ThermalPrinterDialog open={printerOpen} onOpenChange={setPrinterOpen} />
      )}

      {features.posTelegramOrders && (
        <TelegramOrdersDialog
          open={tgOrdersOpen}
          onOpenChange={setTgOrdersOpen}
          orders={pendingTgOrders}
          onAcceptToCart={(ord) => void handleAcceptTelegramOrder(ord)}
          onReject={(ord) => {
            void updateLocalTelegramOrderStatus(ord.id, "rejected").then(() => {
              const s = loadTelegramSettings();
              if (s.botToken && ord.telegram_chat_id) {
                void sendTelegramDirectMessage(
                  s.botToken,
                  ord.telegram_chat_id,
                  `❌ Buyurtmangiz #${ord.id.slice(0, 6)} hozircha rad etildi. Do'kon bilan bog'lanishingiz mumkin.`
                );
              }
              toast.info("Buyurtma rad etildi");
            });
          }}
        />
      )}

      {features.posCameraBarcode && cameraScanOpen && (
        <Suspense fallback={null}>
          <CameraBarcodeDialog
            open={cameraScanOpen}
            onOpenChange={setCameraScanOpen}
            onDetected={handleCameraBarcodeDetected}
          />
        </Suspense>
      )}

      <NewCustomerDialog
        open={addCustomerOpen}
        onOpenChange={setAddCustomerOpen}
        onCreated={async (cust) => {
          await qc.invalidateQueries({ queryKey: ["customers"] });
          setCustomerId(cust.id);
        }}
      />

      <QuickExpenseDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        onCreated={() => qc.invalidateQueries()}
      />

      <CustomerTelegramLinkDialog
        open={!!botLinkCustomer}
        onOpenChange={(v) => {
          if (!v) setBotLinkCustomer(null);
        }}
        customer={botLinkCustomer}
        onLinkUpdated={() => {
          setBotLinkTick((t) => t + 1);
          void qc.invalidateQueries({ queryKey: ["customers"] });
        }}
      />
    </div>
  );
}

/* ======================== CART ITEM ROW (CURSOR-SAFE) ======================== */

function CartItemRow({
  item,
  lastCustomerPrice,
  onUpdate,
  onRemove,
  onSaveGlobalPrice,
}: {
  item: CartItem;
  lastCustomerPrice?: number;
  onUpdate: (patch: Partial<CartItem>) => void;
  onRemove: () => void;
  onSaveGlobalPrice: (price: number) => void;
}) {
  const unit = getProductUnit(item.name, item.category, item.unit);
  const lineTotal = calculateLineTotal({
    product_id: item.product_id,
    quantity: item.quantity,
    sell_price: item.sell_price,
    custom_total: item.custom_total,
  });

  const [qtyDraft, setQtyDraft] = useState(String(item.quantity));
  const [priceDraft, setPriceDraft] = useState(String(item.sell_price));
  const [totalDraft, setTotalDraft] = useState(String(lineTotal));
  const [focusedField, setFocusedField] = useState<"qty" | "price" | "total" | null>(null);

  useEffect(() => {
    if (focusedField !== "qty") setQtyDraft(String(item.quantity));
  }, [item.quantity, focusedField]);

  useEffect(() => {
    if (focusedField !== "price") setPriceDraft(String(item.sell_price));
  }, [item.sell_price, focusedField]);

  useEffect(() => {
    if (focusedField !== "total") setTotalDraft(String(lineTotal));
  }, [lineTotal, focusedField]);

  const priceChangedFromCatalog = Math.round(item.sell_price) !== Math.round(item.catalog_sell_price);

  return (
    <div className="rounded-xl border border-border bg-muted/30 dark:bg-background/60 p-2.5 space-y-2">
      {/* Row 1: Name + delete */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-xs sm:text-sm leading-tight truncate">{item.name}</div>
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            <span className="text-[10px] font-mono text-muted-foreground">
              Astatka: {item.available > 0 ? `${fmtNum(item.available)} ${unit}` : `∞ (cheksiz)`}
            </span>
            {lastCustomerPrice !== undefined && lastCustomerPrice !== item.sell_price && (
              <button
                type="button"
                onClick={() => onUpdate({ sell_price: lastCustomerPrice, custom_total: undefined })}
                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center gap-0.5"
                title="Mijoz oxirgi narxini qo'llash"
              >
                <History className="h-2.5 w-2.5" />
                Oxirgi: {fmtMoney(lastCustomerPrice)}
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive p-1 shrink-0"
          title="O'chirish"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Row 2: Qty controls + quick wholesale increments */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={() => {
              const next = roundQty(item.quantity - 1);
              if (next <= 0) onRemove();
              else onUpdate({ quantity: next, custom_total: undefined });
            }}
          >
            <Minus className="h-3 w-3" />
          </Button>
          <Input
            type="text"
            inputMode="decimal"
            value={qtyDraft}
            onFocus={() => setFocusedField("qty")}
            onBlur={() => {
              setFocusedField(null);
              const n = evaluateCalcExpression(qtyDraft);
              if (n === null || !Number.isFinite(n) || n <= 0) {
                setQtyDraft(String(item.quantity));
              } else {
                const rounded = roundQty(n);
                setQtyDraft(String(rounded));
                onUpdate({ quantity: rounded, custom_total: undefined });
              }
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setQtyDraft(raw);
              const n = evaluateCalcExpression(raw);
              if (n !== null && Number.isFinite(n) && n > 0) {
                onUpdate({ quantity: roundQty(n), custom_total: undefined });
              }
            }}
            className="h-7 w-16 text-center font-mono font-bold text-xs px-1"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={() => onUpdate({ quantity: roundQty(item.quantity + 1), custom_total: undefined })}
          >
            <Plus className="h-3 w-3" />
          </Button>
        </div>

        {/* Wholesale quick add pills */}
        <div className="flex items-center gap-1">
          {[5, 10, 25].map((inc) => (
            <button
              key={inc}
              type="button"
              onClick={() => onUpdate({ quantity: roundQty(item.quantity + inc), custom_total: undefined })}
              className="px-1.5 py-0.5 rounded border border-border/70 bg-card hover:bg-primary/15 hover:border-primary/40 text-[10px] font-mono font-semibold text-muted-foreground hover:text-primary transition-colors"
            >
              +{inc}
            </button>
          ))}
        </div>
      </div>

      {/* Row 3: Unit Price + Line Total override ("umumiy narx yozaolay") */}
      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/40">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-1">
            <label className="text-[10px] text-muted-foreground">Narx (1 {unit})</label>
            {priceChangedFromCatalog && (
              <button
                type="button"
                onClick={() => {
                  const evaluated = evaluateCalcExpression(priceDraft);
                  const finalP = Math.max(0, Math.round(evaluated ?? item.sell_price));
                  setPriceDraft(String(finalP));
                  onSaveGlobalPrice(finalP);
                }}
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 active:scale-[0.97] flex items-center gap-0.5 transition-colors"
                title="Yangi narxni mahsulot katalogiga doimiy saqlash"
              >
                <Save className="h-2.5 w-2.5" />
                Doimiy saqlash
              </button>
            )}
          </div>
          <MoneyInput
            allowCalc
            value={priceDraft}
            onFocus={() => setFocusedField("price")}
            onBlur={() => {
              setFocusedField(null);
              const evaluated = evaluateCalcExpression(priceDraft);
              const n = evaluated !== null ? evaluated : item.sell_price;
              const safe = Math.max(0, Math.round(n));
              setPriceDraft(String(safe));
              onUpdate({ sell_price: safe, custom_total: undefined });
            }}
            onValueChange={(raw) => {
              setPriceDraft(raw);
              const evaluated = evaluateCalcExpression(raw);
              if (evaluated !== null && Number.isFinite(evaluated)) {
                onUpdate({ sell_price: Math.max(0, Math.round(evaluated)), custom_total: undefined });
              }
            }}
            className="h-7 text-xs text-right px-2"
          />
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center justify-between">
            <label className="text-[10px] text-muted-foreground">Jami summa</label>
            {item.custom_total !== undefined && (
              <span className="text-[9px] text-amber-400 font-semibold">Erkin jami</span>
            )}
          </div>
          <MoneyInput
            allowCalc
            value={totalDraft}
            onFocus={() => setFocusedField("total")}
            onBlur={() => {
              setFocusedField(null);
              const evaluated = evaluateCalcExpression(totalDraft);
              const n = evaluated !== null ? evaluated : lineTotal;
              const safeTotal = Math.max(0, Math.round(n));
              const unitP = item.quantity > 0 ? Math.round((safeTotal / item.quantity) * 100) / 100 : 0;
              setTotalDraft(String(safeTotal));
              onUpdate({ custom_total: safeTotal, sell_price: unitP });
            }}
            onValueChange={(raw) => {
              setTotalDraft(raw);
              const evaluated = evaluateCalcExpression(raw);
              if (evaluated !== null && Number.isFinite(evaluated)) {
                const safeTotal = Math.max(0, Math.round(evaluated));
                const unitP = item.quantity > 0 ? Math.round((safeTotal / item.quantity) * 100) / 100 : 0;
                onUpdate({ custom_total: safeTotal, sell_price: unitP });
              }
            }}
            className="h-7 text-xs font-bold text-primary text-right px-2"
          />
        </div>
      </div>
    </div>
  );
}

/* ======================== CUSTOMER SEARCH ======================== */

function CustomerSearch({
  customers,
  value,
  onChange,
  onAddNew,
  onBotLink,
  botLinkTick = 0,
}: {
  customers: LocalCustomer[];
  value: string;
  onChange: (v: string) => void;
  onAddNew: () => void;
  onBotLink?: (customer: LocalCustomer) => void;
  botLinkTick?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = !value || value === "walkin" ? null : customers.find((c) => c.id === value) ?? null;
  const selectedBotLinked = useMemo(() => {
    void botLinkTick;
    return selected ? getLocalCustomerTelegramLink(selected.id)?.linkStatus === "linked" : false;
  }, [selected, botLinkTick]);

  const visibleCustomers = useMemo(() => {
    const q = query.trim();
    if (!q) {
      return {
        items: customers.slice(0, 150),
        totalMatched: customers.length,
      };
    }
    const matcher = createSearchMatcher(q);
    const list = customers.filter((c) => matcher(c.name) || matchPhone(c.phone, q));
    return {
      items: list.slice(0, 150),
      totalMatched: list.length,
    };
  }, [customers, query]);

  return (
    <div className="flex items-center gap-1.5">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            data-testid="pos-customer-trigger"
            className={cn(
              "h-10 flex-1 justify-between text-xs px-2.5 min-w-0",
              selected
                ? "border-emerald-500/40 bg-background/80"
                : "border-amber-500/60 bg-background/80 text-amber-300 font-medium"
            )}
          >
            <span className="truncate">
              {selected
                ? `${selected.name}${selected.balance > 0 ? ` (qarz: ${fmtMoney(selected.balance)})` : ""}`
                : "Mijozni tanlang (majburiy)..."}
            </span>
            <ChevronsUpDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent portal={false} className="w-[min(320px,calc(100vw-2rem))] p-0 z-[70]" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Mijoz ismi yoki telefoni..."
              value={query}
              onValueChange={setQuery}
            />
            <CommandList className="max-h-[48vh]">
              {visibleCustomers.items.length === 0 && (
                <div className="py-4 text-center text-xs text-muted-foreground">Mijoz topilmadi</div>
              )}
              <CommandGroup>
                <CommandItem
                  value="__add_new__"
                  onSelect={() => {
                    setOpen(false);
                    onAddNew();
                  }}
                  className="text-primary font-medium"
                >
                  <UserPlus className="mr-2 h-3.5 w-3.5" />
                  <span>+ Yangi mijoz qo'shish</span>
                </CommandItem>
                {visibleCustomers.items.map((c) => (
                  <CommandItem
                    key={c.id}
                    value={c.id}
                    onSelect={() => {
                      onChange(c.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn("mr-2 h-3.5 w-3.5", value === c.id ? "opacity-100" : "opacity-0")} />
                    <div className="flex flex-1 items-center justify-between gap-2 min-w-0">
                      <div className="truncate">
                        <div className="text-xs font-medium truncate flex items-center gap-1">
                          {c.pinned && <Star className="h-3 w-3 text-amber-400 fill-amber-400 shrink-0" />}
                          <span className="truncate">{c.name}</span>
                          {getLocalCustomerTelegramLink(c.id)?.linkStatus === "linked" && (
                            <span className="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-400 shrink-0">
                              Bot ✓
                            </span>
                          )}
                        </div>
                        {c.phone && <div className="text-[10px] text-muted-foreground">{c.phone}</div>}
                      </div>
                      {c.balance !== 0 && (
                        <span
                          className={cn(
                            "font-mono text-[10px] shrink-0",
                            c.balance > 0 ? "text-amber-400" : "text-emerald-400"
                          )}
                        >
                          {c.balance > 0 ? `Qarz: ${fmtMoney(c.balance)}` : `Avans: ${fmtMoney(Math.abs(c.balance))}`}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}
                {visibleCustomers.totalMatched > visibleCustomers.items.length && (
                  <div className="px-3 py-1.5 text-[10px] text-muted-foreground text-center border-t">
                    Yana {visibleCustomers.totalMatched - visibleCustomers.items.length} ta mijoz — qidiruvga yozing
                  </div>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {selected && onBotLink && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onBotLink(selected)}
          title={selectedBotLinked ? "Telegram bot ulangan (boshqarish)" : "Tanlangan mijozni Telegram botga ulash"}
          className={cn(
            "h-10 px-2.5 shrink-0 gap-1 transition-colors",
            selectedBotLinked
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
              : "border-sky-500/45 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20"
          )}
        >
          <Send className="h-3.5 w-3.5" />
          <span className="text-xs font-semibold">{selectedBotLinked ? "Bot ✓" : "Bot"}</span>
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-10 px-2.5 shrink-0 gap-1 border-primary/40 text-primary hover:bg-primary/10"
        onClick={onAddNew}
        title="Yangi mijoz qo'shish"
      >
        <UserPlus className="h-4 w-4" />
        <span className="text-xs font-semibold hidden sm:inline">Yangi</span>
      </Button>
    </div>
  );
}

/* ======================== CART PANEL ======================== */

function CartPanel(props: {
  cart: CartItem[];
  customers: LocalCustomer[];
  customerId: string;
  setCustomerId: (v: string) => void;
  selectedCustomer: LocalCustomer | null;
  customerLastPrices: Record<string, number>;
  method: "cash" | "click" | "split";
  setMethod: (v: "cash" | "click" | "split") => void;
  discountType: "amount" | "percent";
  setDiscountType: (v: "amount" | "percent") => void;
  discountInput: string;
  setDiscountInput: (v: string) => void;
  paidInput: string;
  setPaidInput: (v: string) => void;
  cashSplitInput: string;
  setCashSplitInput: (v: string) => void;
  clickSplitInput: string;
  setClickSplitInput: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  promiseDate: string;
  setPromiseDate: (v: string) => void;
  financials: ReturnType<typeof calculateSaleFinancials>;
  updateCartItem: (productId: string, patch: Partial<CartItem>) => void;
  removeCartItem: (productId: string) => void;
  onSaveLinePrice: (item: CartItem, explicitPrice?: number) => void;
  onClear: () => void;
  onHold: () => void;
  onSubmit: () => void;
  onOpenAddCustomer: () => void;
  onOpenBotLink?: (c: LocalCustomer) => void;
  botLinkTick?: number;
  isSubmitting: boolean;
  activeShift: unknown;
  lastCustomerOrder?: LocalSale | null;
  onLoadLastOrder?: () => void;
  allowHold?: boolean;
  allowLastOrder?: boolean;
  creditLimitGuard?: boolean;
  isMobileSheet?: boolean;
}) {
  const {
    cart,
    customers,
    customerId,
    setCustomerId,
    selectedCustomer,
    customerLastPrices,
    method,
    setMethod,
    discountType,
    setDiscountType,
    discountInput,
    setDiscountInput,
    paidInput,
    setPaidInput,
    cashSplitInput,
    setCashSplitInput,
    clickSplitInput,
    setClickSplitInput,
    note,
    setNote,
    promiseDate,
    setPromiseDate,
    financials,
    updateCartItem,
    removeCartItem,
    onSaveLinePrice,
    onClear,
    onHold,
    onSubmit,
    onOpenAddCustomer,
    onOpenBotLink,
    botLinkTick = 0,
    isSubmitting,
    activeShift,
    lastCustomerOrder,
    onLoadLastOrder,
    allowHold = true,
    allowLastOrder = true,
    creditLimitGuard = true,
    isMobileSheet = false,
  } = props;

  const previousDebt = selectedCustomer?.balance ?? 0;
  const newCustomerBalance = selectedCustomer
    ? Math.round((previousDebt + financials.net_debt_delta) * 100) / 100
    : financials.remaining_debt;
  const limitVal = Number(selectedCustomer?.credit_limit ?? 0);
  const creditLimitExceeded = Boolean(
    creditLimitGuard && selectedCustomer && limitVal > 0 && newCustomerBalance > limitVal
  );

  return (
    <div
      className={cn(
        "min-w-0 space-y-2.5",
        isMobileSheet ? "p-0" : "rounded-xl border bg-card/90 p-2.5 shadow-sm"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-xs sm:text-sm">Savat ({cart.length})</span>
          <Badge variant="outline" className="text-[10px] py-0 h-5 border-emerald-500/40 text-emerald-400">
            {activeShift ? "Smena faol" : "Mustaqil"}
          </Badge>
        </div>
        {cart.length > 0 && (
          <div className="flex items-center gap-1">
            {allowHold && (
              <Button variant="ghost" size="sm" onClick={onHold} className="h-6 px-1.5 text-[11px] text-amber-400">
                <PauseCircle className="h-3 w-3 mr-1" /> Saqlash
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onClear} className="h-6 px-1.5 text-[11px] text-destructive">
              Tozalash
            </Button>
          </div>
        )}
      </div>

      {/* Customer selector */}
      <CustomerSearch
        customers={customers}
        value={customerId}
        onChange={setCustomerId}
        onAddNew={onOpenAddCustomer}
        onBotLink={onOpenBotLink}
        botLinkTick={botLinkTick}
      />

      {allowLastOrder && selectedCustomer && lastCustomerOrder && cart.length === 0 && onLoadLastOrder && (
        <button
          type="button"
          onClick={onLoadLastOrder}
          className="w-full flex items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-left text-xs text-sky-300 hover:bg-sky-500/20 active:scale-[0.99] transition-transform"
        >
          <span className="flex items-center gap-1.5 font-medium truncate">
            <RotateCcw className="h-3 w-3 shrink-0" />
            <span className="truncate">
              O'tgan zakaz ({lastCustomerOrder.items.length} xil)
            </span>
          </span>
          <span className="font-mono font-bold shrink-0">{fmtMoney(lastCustomerOrder.total_sale)}</span>
        </button>
      )}

      {/* Cart items: mobile expands freely so ALL items show cleanly without a cramped 260px box; desktop scrolls */}
      <div
        className={cn(
          "space-y-1.5 min-w-0",
          !isMobileSheet && "lg:max-h-[340px] lg:overflow-y-auto lg:pr-0.5"
        )}
      >
        {cart.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground border border-dashed rounded-xl">
            Chapdan mahsulot tanlang yoki tepadan &quot;+ Yangi&quot; bosing
          </div>
        ) : (
          cart.map((item) => (
            <CartItemRow
              key={item.product_id}
              item={item}
              lastCustomerPrice={
                Boolean(customerId && customerId !== "walkin")
                  ? customerLastPrices[item.product_id]
                  : undefined
              }
              onUpdate={(patch) => updateCartItem(item.product_id, patch)}
              onRemove={() => removeCartItem(item.product_id)}
              onSaveGlobalPrice={(p) => onSaveLinePrice(item, p)}
            />
          ))
        )}
      </div>

      {cart.length > 0 && (
        <>
          {/* Compact Discount + Note + Payment Method */}
          <div className="space-y-1.5 border-t pt-2">
            {/* Payment method */}
            <div className="grid grid-cols-3 gap-1.5">
              <Button
                type="button"
                variant={method === "cash" ? "default" : "outline"}
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => setMethod("cash")}
              >
                <Banknote className="h-3.5 w-3.5" /> Naqd
              </Button>
              <Button
                type="button"
                variant={method === "click" ? "default" : "outline"}
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => setMethod("click")}
              >
                <CreditCard className="h-3.5 w-3.5" /> Click
              </Button>
              <Button
                type="button"
                variant={method === "split" ? "default" : "outline"}
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={() => setMethod("split")}
              >
                <Layers className="h-3.5 w-3.5" /> Bo'lib
              </Button>
            </div>

            {method === "split" ? (
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[10px] text-muted-foreground">Naqd</label>
                    <button
                      type="button"
                      onClick={() => {
                        const clickVal = Math.max(0, Math.round(parseNumericOrCalc(clickSplitInput, 0)));
                        setCashSplitInput(String(Math.max(0, financials.total_sale - clickVal)));
                      }}
                      className="text-[10px] text-primary hover:underline font-medium"
                    >
                      Qolgani
                    </button>
                  </div>
                  <MoneyInput
                    allowCalc
                    showWords
                    placeholder="0"
                    value={cashSplitInput}
                    onValueChange={setCashSplitInput}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[10px] text-muted-foreground">Click</label>
                    <button
                      type="button"
                      onClick={() => {
                        const cashVal = Math.max(0, Math.round(parseNumericOrCalc(cashSplitInput, 0)));
                        setClickSplitInput(String(Math.max(0, financials.total_sale - cashVal)));
                      }}
                      className="text-[10px] text-primary hover:underline font-medium"
                    >
                      Qolgani
                    </button>
                  </div>
                  <MoneyInput
                    allowCalc
                    showWords
                    placeholder="0"
                    value={clickSplitInput}
                    onValueChange={setClickSplitInput}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-1.5">
                <MoneyInput
                  allowCalc
                  showWords
                  wrapperClassName="flex-1"
                  placeholder="To'landi (bo'sh = to'liq)"
                  value={paidInput}
                  onValueChange={setPaidInput}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && paidInput.trim()) {
                      const v = evaluateCalcExpression(paidInput);
                      if (v !== null) setPaidInput(String(Math.max(0, Math.round(v))));
                    }
                  }}
                  className="h-8 text-xs"
                />
                {paidInput !== "0" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPaidInput("0")}
                    className="h-8 px-2 text-[11px] shrink-0 text-amber-400 border-amber-500/40"
                    title="To'liq nasiyaga yozish"
                  >
                    Qarzga
                  </Button>
                )}
                {paidInput !== "" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPaidInput("")}
                    className="h-8 px-2 text-[11px] shrink-0"
                  >
                    To'liq
                  </Button>
                )}
                {selectedCustomer && previousDebt > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPaidInput(String(Math.round(financials.total_sale + previousDebt)))}
                    className="h-8 px-2 text-[10px] shrink-0 border-emerald-500/40 text-emerald-400"
                    title="Bugungi sotuv + eski qarzni bittada yopish"
                  >
                    +Qarz
                  </Button>
                )}
              </div>
            )}

            {/* Compact 1-row Discount + Note */}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-lg border bg-background overflow-hidden w-[132px] shrink-0">
                <MoneyInput
                  placeholder="Chegirma"
                  value={discountInput}
                  onValueChange={setDiscountInput}
                  className="h-7 text-[11px] border-0 px-2 focus-visible:ring-0"
                />
                <button
                  type="button"
                  onClick={() => setDiscountType(discountType === "amount" ? "percent" : "amount")}
                  className="h-7 px-2 text-[10px] font-semibold bg-muted text-muted-foreground hover:text-foreground shrink-0 border-l"
                  title="Chegirma turini almashtirish"
                >
                  {discountType === "percent" ? "%" : "so'm"}
                </button>
              </div>
              <Input
                placeholder="Izoh..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="h-7 text-[11px] flex-1"
              />
            </div>
          </div>

          {/* IXCHAM SUMMA NAZORATI (Jami / Kiritilgan / Yana yetmayapti / Mijoz qarzi) */}
          <div className="rounded-lg border border-border/80 bg-muted/40 p-2 space-y-1 text-xs">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold uppercase tracking-wide text-muted-foreground">
                Summa nazorati
              </span>
              <span
                className={cn(
                  "font-mono font-bold tabular-nums",
                  financials.overpaid > 0
                    ? "text-sky-400"
                    : financials.shortfall > 0
                      ? "text-amber-400"
                      : "text-emerald-400"
                )}
              >
                {financials.overpaid > 0 ? "Ortiqcha" : `${financials.covered_percent}%`}
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-background overflow-hidden">
              <div
                className={cn(
                  "h-full transition-all duration-150",
                  financials.overpaid > 0
                    ? "bg-sky-500"
                    : financials.shortfall > 0
                      ? "bg-amber-400"
                      : "bg-emerald-500"
                )}
                style={{ width: `${Math.max(0, Math.min(100, financials.covered_percent))}%` }}
              />
            </div>

            <div className="space-y-0.5 font-mono tabular-nums">
              {financials.discount_amount > 0 && (
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>Tovar: {fmtMoney(financials.subtotal)}</span>
                  <span className="text-emerald-400">-{fmtMoney(financials.discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-xs font-bold">
                <span>Jami summa:</span>
                <span className="text-primary">{fmtMoney(financials.total_sale)}</span>
              </div>
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-muted-foreground">
                  Kiritilgan{!financials.is_explicit_payment && method !== "split" ? " (avto)" : ""}:
                </span>
                <span className="text-emerald-400 font-bold">{fmtMoney(financials.amount_paid)}</span>
              </div>
              {method === "split" && (financials.cash_paid > 0 || financials.click_paid > 0) && (
                <div className="flex justify-end gap-2 text-[10px] text-muted-foreground">
                  <span>Naqd: {fmtMoney(financials.cash_paid)}</span>
                  <span>·</span>
                  <span>Click: {fmtMoney(financials.click_paid)}</span>
                </div>
              )}
            </div>

            {financials.shortfall > 0 ? (
              <div className="rounded-md border border-amber-500/50 bg-amber-500/15 px-2 py-1 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                <span className="font-bold text-amber-300">Yana pul yetmayapti:</span>
                <span className="font-extrabold text-amber-300 shrink-0">{fmtMoney(financials.shortfall)}</span>
              </div>
            ) : financials.overpaid > 0 ? (
              <div className="rounded-md border border-sky-500/50 bg-sky-500/15 px-2 py-1 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                <span className="font-bold text-sky-300">
                  {previousDebt > 0 ? "Ortiqcha (eski qarzga):" : "Ortiqcha / Qaytim:"}
                </span>
                <span className="font-extrabold text-sky-300 shrink-0">+{fmtMoney(financials.overpaid)}</span>
              </div>
            ) : (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                <span className="font-semibold text-emerald-400">✓ To'liq qoplandi</span>
                <span className="font-bold text-emerald-400">0 so'm qarz</span>
              </div>
            )}

            {selectedCustomer && (previousDebt !== 0 || financials.net_debt_delta !== 0) && (
              <div className="flex justify-between items-center border-t border-border/50 pt-1 font-mono tabular-nums text-[10px]">
                <span className="text-muted-foreground">
                  {previousDebt > 0 ? `Eski: ${fmtMoney(previousDebt)} → Yakuniy:` : "Yakuniy balans:"}
                </span>
                <span className={newCustomerBalance > 0 ? "text-amber-400 font-bold" : "text-emerald-400 font-bold"}>
                  {newCustomerBalance > 0
                    ? `${fmtMoney(newCustomerBalance)} qarz`
                    : newCustomerBalance < 0
                      ? `${fmtMoney(Math.abs(newCustomerBalance))} avans`
                      : "0 so'm"}
                </span>
              </div>
            )}

            {financials.remaining_debt > 0 && selectedCustomer && (
              <div className="border-t border-border/50 pt-1.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span className="flex items-center gap-1 font-medium">
                    <CalendarClock className="h-3 w-3 text-amber-400" />
                    Qarz va'da muddati:
                  </span>
                  {promiseDate && (
                    <button
                      type="button"
                      onClick={() => setPromiseDate("")}
                      className="text-[10px] text-rose-400 hover:underline"
                    >
                      Tozalash ({promiseDate})
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { label: "Ertaga", days: 1 },
                    { label: "+3 kun", days: 3 },
                    { label: "+7 kun", days: 7 },
                    { label: "+15 kun", days: 15 },
                  ].map((opt) => {
                    const d = new Date();
                    d.setDate(d.getDate() + opt.days);
                    const iso = localDateISO(d);
                    return (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setPromiseDate(promiseDate === iso ? "" : iso)}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors",
                          promiseDate === iso
                            ? "border-amber-500 bg-amber-500/20 text-amber-400 font-semibold"
                            : "border-border bg-card text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                  <input
                    type="date"
                    value={promiseDate}
                    onChange={(e) => setPromiseDate(e.target.value)}
                    className="h-5 rounded border border-border bg-card px-1 text-[10px] font-mono text-foreground"
                  />
                </div>
              </div>
            )}
          </div>

          {creditLimitExceeded && (
            <div className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-300 flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-400" />
              <span>
                Qarz limiti ({fmtMoney(limitVal)}) oshmoqda! Yakuniy qarz: <b>{fmtMoney(newCustomerBalance)}</b>.
              </span>
            </div>
          )}

          <Button
            type="button"
            className="w-full h-10 font-bold text-sm shadow-md"
            disabled={isSubmitting || !selectedCustomer}
            onClick={onSubmit}
          >
            {isSubmitting
              ? "Saqlanmoqda..."
              : !selectedCustomer
                ? "Avval mijozni tanlang"
                : `Sotuvni yakunlash · ${fmtMoney(financials.total_sale)}`}
          </Button>
        </>
      )}
    </div>
  );
}

/* ======================== QUICK ADD / EDIT MODALS ======================== */

function QuickAddProductDialog({
  open,
  onOpenChange,
  defaultName,
  categories,
  warehouseId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultName: string;
  categories: string[];
  warehouseId: string;
  onCreated: (prod: Awaited<ReturnType<typeof createLocalProduct>>, addImmediately: boolean) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [unit, setUnit] = useState("dona");
  const [unitLocked, setUnitLocked] = useState(false);
  const [barcode, setBarcode] = useState("");
  const [initialStock, setInitialStock] = useState("0");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [inChart, setInChart] = useState(true);
  const [addImmediately, setAddImmediately] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setCategory("");
      setSellPrice("");
      setCostPrice("");
      setUnit(defaultName ? getProductUnit(defaultName) : "dona");
      setUnitLocked(false);
      setBarcode("");
      setInitialStock("0");
      setImageUrl(null);
      setPinned(true);
      setInChart(true);
      setAddImmediately(true);
    }
  }, [open, defaultName]);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!unitLocked && val.trim()) {
      setUnit(getProductUnit(val, category));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Mahsulot nomini kiriting");
      return;
    }
    setSaving(true);
    try {
      const prod = await createLocalProduct({
        name: name.trim(),
        category: category.trim() || null,
        sell_price: safeNumber(sellPrice, 0),
        cost_price: safeNumber(costPrice, 0),
        unit,
        barcode: barcode.trim() || null,
        initial_stock: safeNumber(initialStock, 0),
        warehouse_id: warehouseId || undefined,
        image_url: imageUrl,
        pinned,
        in_chart: inChart,
      });
      await onCreated(prod, addImmediately);
      toast.success(`"${prod.name}" qo'shildi`);
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Yangi mahsulot qo'shish</DialogTitle>
          <DialogDescription>Oflayn bazaga darhol qo'shiladi (soni cheksiz sotiladi)</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <Label className="text-xs">Mahsulot nomi *</Label>
            <Input
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="Masalan: Toshkent Un 50kg"
              required
              autoFocus
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <Label className="text-xs">Sotuv narxi (so'm)</Label>
              <MoneyInput
                showWords
                value={sellPrice}
                onValueChange={setSellPrice}
                placeholder="225 000"
              />
            </div>
            <div>
              <Label className="text-xs">Tannarxi (ixtiyoriy)</Label>
              <MoneyInput
                showWords
                value={costPrice}
                onValueChange={setCostPrice}
                placeholder="200 000"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label className="text-xs">Birlik</Label>
              <Select value={unit} onValueChange={(v) => { setUnit(v); setUnitLocked(true); }}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dona">dona</SelectItem>
                  <SelectItem value="qop">qop</SelectItem>
                  <SelectItem value="kg">kg</SelectItem>
                  <SelectItem value="litr">litr</SelectItem>
                  <SelectItem value="blok">blok</SelectItem>
                  <SelectItem value="pachka">pachka</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Toifa</Label>
              <Input
                list="pos-category-list"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Oziq-ovqat"
              />
              <datalist id="pos-category-list">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <Label className="text-xs">Boshlang'ich qoldiq</Label>
              <Input
                type="number"
                value={initialStock}
                onChange={(e) => setInitialStock(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Shtrix-kod (ixtiyoriy)</Label>
            <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="47800..." />
          </div>
          <ProductImagePicker value={imageUrl} onChange={setImageUrl} />
          <div className="flex flex-wrap gap-3 text-xs pt-1">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              <span>⭐ Belgilanganlarga qo'shish</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={inChart} onChange={(e) => setInChart(e.target.checked)} />
              <span>📊 Grafik/hisobotda ko'rsatish</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={addImmediately}
                onChange={(e) => setAddImmediately(e.target.checked)}
              />
              <span>Darhol savatga qo'shish</span>
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Bekor qilish
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saqlanmoqda..." : "Saqlash"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function QuickEditProductDialog({
  product,
  categories,
  onClose,
  onUpdated,
  onDeleted,
}: {
  product: CatalogProduct | null;
  categories: string[];
  onClose: () => void;
  onUpdated: (p: Awaited<ReturnType<typeof updateLocalProduct>>) => Promise<void>;
  onDeleted: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [stockQty, setStockQty] = useState("0");
  const [unit, setUnit] = useState("dona");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [inChart, setInChart] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (product) {
      setName(product.name);
      setCategory(product.category ?? "");
      setSellPrice(String(product.sell_price));
      setCostPrice(String(product.minCost ?? 0));
      setStockQty(String(product.total ?? 0));
      setUnit(getProductUnit(product.name, product.category, product.unit));
      setImageUrl(product.image_url ?? null);
      setPinned(product.pinned);
      setInChart(product.in_chart);
      setConfirmingDelete(false);
    }
  }, [product?.product_id]);

  if (!product) return null;

  const handleDelete = async () => {
    setSaving(true);
    try {
      await deleteLocalProduct(product.product_id);
      await onDeleted(product.product_id);
      toast.success(`"${product.name}" o'chirildi (eski sotuvlar saqlanadi)`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedSell = evaluateCalcExpression(sellPrice);
      const parsedCost = evaluateCalcExpression(costPrice);
      const updated = await updateLocalProduct(product.product_id, {
        name: name.trim(),
        category: category.trim() || null,
        sell_price: parsedSell !== null ? Math.max(0, Math.round(parsedSell)) : product.sell_price,
        cost_price: parsedCost !== null ? Math.max(0, Math.round(parsedCost)) : product.minCost,
        stock_qty: Math.max(0, safeNumber(stockQty, product.total)),
        unit,
        image_url: imageUrl,
        pinned,
        in_chart: inChart,
      });
      await onUpdated(updated);
      void pushLocalChangesToNetwork({ silent: true });
      toast.success(`"${updated.name}" narxi va sozlamalari saqlandi`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Narx va belgilarni tahrirlash</DialogTitle>
          <DialogDescription>O'zgarishlar darhol kassa, narxnoma va jadvalda aks etadi</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <Label className="text-xs">Nomi</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label className="text-xs">Sotuv narxi</Label>
              <MoneyInput
                value={sellPrice}
                onValueChange={setSellPrice}
                autoFocus
                className="font-bold"
              />
            </div>
            <div>
              <Label className="text-xs">Tannarxi</Label>
              <MoneyInput
                value={costPrice}
                onValueChange={setCostPrice}
              />
            </div>
            <div>
              <Label className="text-xs">Astatka</Label>
              <Input
                type="number"
                inputMode="decimal"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                className="font-mono text-sky-400 font-semibold"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">Toifa</Label>
              <Input
                list="pos-edit-cat-list"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              <datalist id="pos-edit-cat-list">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <Label className="text-xs">Birlik</Label>
              <Select value={unit} onValueChange={setUnit}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dona">dona</SelectItem>
                  <SelectItem value="qop">qop</SelectItem>
                  <SelectItem value="kg">kg</SelectItem>
                  <SelectItem value="litr">litr</SelectItem>
                  <SelectItem value="blok">blok</SelectItem>
                  <SelectItem value="pachka">pachka</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <ProductImagePicker value={imageUrl} onChange={setImageUrl} />
          <div className="flex flex-col gap-2 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              <span>⭐ Belgilangan mahsulotlarga qo'shish</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={inChart} onChange={(e) => setInChart(e.target.checked)} />
              <span>📊 Grafik / Kunlik jadvalda ko'rsatish</span>
            </label>
          </div>
          <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
            {confirmingDelete ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={saving}
                onClick={handleDelete}
                className="gap-1 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" /> Ha, o'chirish!
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => setConfirmingDelete(true)}
                className="gap-1 text-xs text-destructive hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" /> O'chirish
              </Button>
            )}
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Bekor
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saqlanmoqda..." : "Saqlash"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
