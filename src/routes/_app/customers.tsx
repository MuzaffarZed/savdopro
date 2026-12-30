import { createFileRoute, Link, Outlet, useChildMatches } from "@tanstack/react-router";
import { useState, useRef, useDeferredValue, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteLocalCustomer,
  deleteLocalDebtPayment,
  listLocalCustomers,
  listLocalPayments,
  listLocalReturns,
  listLocalSales,
  mergeLocalCustomers,
  processLocalDebtPayment,
  rollbackOrDeleteLocalSale,
  updateLocalCustomer,
  updateLocalDebtPayment,
} from "@/lib/local-db";
import { NewCustomerDialog, compressImageToDataUrl } from "@/components/customers/NewCustomerDialog";
import { CustomerReturnDialog } from "@/components/customers/CustomerReturnDialog";
import { dayBoundsMs } from "@/lib/accounting";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Plus,
  Trash2,
  User,
  Wallet,
  ChevronRight,
  Phone,
  AlertCircle,
  ShoppingCart,
  Pencil,
  ExternalLink,
  MessageSquare,
  Clock,
  Search,
  Users,
  Package,
  ChevronDown,
  MapPin,
  Navigation,
  Upload,
  Camera,
  Bell,
  Send,
  FileText,
  Share2,
  CheckCircle2,
  Printer,
  QrCode,
  Star,
  History,
  RotateCcw,
  GitMerge,
} from "lucide-react";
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
import { toast } from "sonner";
import { fmtMoney, fmtDate, localDateISO, newIdempotencyKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { lazy, Suspense, useMemo } from "react";
const CustomersMapPanel = lazy(() =>
  import("@/components/customers/CustomersMapPanel").then((m) => ({ default: m.CustomersMapPanel })),
);
import { NasiyaSettingsDialog } from "@/components/nasiya/NasiyaSettingsDialog";
import { CustomerTelegramLinkDialog } from "@/components/customers/CustomerTelegramLinkDialog";
import {
  formatPaymentReceiptMessage,
  enqueueAndSendTelegramMessage,
  getCustomerTelegramLink,
  getLocalCustomerTelegramLink,
  loadTelegramSettings,
  sendCustomerFullHistoryToTelegram,
  sendCustomerDebtReminderToTelegram,
} from "@/lib/telegram-service";
import {
  dispatchNasiyaPaymentNotification,
  getCustomerTelegramChatId,
  loadNasiyaSettings,
  saveNasiyaSettings,
} from "@/lib/nasiya-notify";
import {
  hasNativeSmsPermission,
  isAndroidNativeApp,
  requestNativeSmsPermission,
  sendDeviceSms,
} from "@/lib/native-bridge";
import { printDebtPaymentReceipt, printAktSverka } from "@/lib/receipt";
import { rankCustomersSmart } from "@/lib/search-utils";
import { useFeatureFlags } from "@/lib/feature-settings";
import { BossPinPromptDialog } from "@/components/safety/BossPinPromptDialog";
import { isSafetyPinEnabled } from "@/lib/safety-pin";
const LocationPicker = lazy(() =>
  import("@/components/LocationPicker").then((m) => ({ default: m.LocationPicker })),
);
function MapFallback() {
  return <div className="h-[280px] rounded-md border bg-muted/30 animate-pulse" />;
}

function CustomersRouteView() {
  const childMatches = useChildMatches();
  if (childMatches.length > 0) return <Outlet />;
  return <CustomersPage />;
}

export const Route = createFileRoute("/_app/customers")({ component: CustomersRouteView });

function mapsUrl(lat: number, lng: number) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

function CustomersPage() {
  const features = useFeatureFlags();
  const { profile, isSuperAdmin } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [mapViewOpen, setMapViewOpen] = useState(false);
  const [promiseDateInput, setPromiseDateInput] = useState("");
  const [balanceFilter, setBalanceFilter] = useState<
    "all" | "due_today" | "unvisited_today" | "debtors" | "credit" | "settled"
  >("all");
  const [returnCustomer, setReturnCustomer] = useState<{ id: string; name: string; balance: number } | null>(null);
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
  const [payOpen, setPayOpen] = useState(false);
  const [payCustomer, setPayCustomer] = useState<{
    id: string;
    name: string;
    balance: number;
    phone?: string | null;
  } | null>(null);
  const [linkCustomer, setLinkCustomer] = useState<{
    id: string;
    name: string;
    phone?: string | null;
  } | null>(null);
  const [nasiyaSettingsOpen, setNasiyaSettingsOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "click">("cash");
  const [payNote, setPayNote] = useState("");
  const [payIdemKey, setPayIdemKey] = useState(newIdempotencyKey());
  const [paymentSuccess, setPaymentSuccess] = useState<{
    customerName: string;
    customerPhone?: string | null;
    amountPaid: number;
    debtCleared: number;
    remainingDebt: number;
    paymentMethod: "cash" | "click";
    paymentNo: string;
    note?: string;
    date: Date;
    isOffline?: boolean;
  } | null>(null);
  const [aktSverkaCustomer, setAktSverkaCustomer] = useState<{
    id: string;
    name: string;
    balance: number;
    phone?: string | null;
    opening_balance?: number | string | null;
  } | null>(null);
  const [quickId, setQuickId] = useState<string | null>(null);
  const [editPay, setEditPay] = useState<{
    id: string;
    amount: string;
    note: string;
    method: "cash" | "click";
  } | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [deletePayId, setDeletePayId] = useState<string | null>(null);
  const [rollbackId, setRollbackId] = useState<string | null>(null);
  const [pinAction, setPinAction] = useState<{ label: string; run: () => void } | null>(null);
  const [mergeSource, setMergeSource] = useState<{ id: string; name: string; balance: number } | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string>("");
  const [merging, setMerging] = useState(false);
  const [editCustomer, setEditCustomer] = useState<{
    id: string;
    name: string;
    phone: string;
    balance: string;
    creditLimit: string;
    address: string;
    lat: string;
    lng: string;
    imageUrl: string | null;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [expandedSale, setExpandedSale] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
  });

  const updateCustomer = useMutation({
    mutationFn: async () => {
      if (!editCustomer) return;
      const trimmedName = editCustomer.name.trim();
      if (!trimmedName) throw new Error("Ism bo'sh bo'lmasligi kerak");
      const lat = editCustomer.lat.trim() ? Number(editCustomer.lat) : null;
      const lng = editCustomer.lng.trim() ? Number(editCustomer.lng) : null;
      if ((lat !== null && Number.isNaN(lat)) || (lng !== null && Number.isNaN(lng)))
        throw new Error("Lokatsiya raqam bo'lishi kerak");
      const limit = Number(editCustomer.creditLimit);
      const op = Number(editCustomer.balance);
      if (isSuperAdmin && !Number.isFinite(op)) throw new Error("Boshlang'ich qarz noto'g'ri");

      await updateLocalCustomer(editCustomer.id, {
        name: trimmedName,
        phone: editCustomer.phone.trim() || null,
        address: editCustomer.address.trim() || null,
        latitude: lat,
        longitude: lng,
        image_url: editCustomer.imageUrl,
        credit_limit: Number.isFinite(limit) && limit > 0 ? limit : 0,
        ...(isSuperAdmin ? { opening_balance: op } : {}),
      });
    },
    onSuccess: () => {
      toast.success("Mijoz yangilandi");
      setEditCustomer(null);
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function openEditFor(c: {
    id: string;
    name: string;
    phone: string | null;
    balance: number | string;
    opening_balance?: number | string;
    credit_limit?: number;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    image_url?: string | null;
  }) {
    setEditCustomer({
      id: c.id,
      name: c.name,
      phone: c.phone ?? "",
      balance: String(c.opening_balance ?? c.balance),
      creditLimit: String(c.credit_limit ?? 0),
      address: c.address ?? "",
      lat: c.latitude != null ? String(c.latitude) : "",
      lng: c.longitude != null ? String(c.longitude) : "",
      imageUrl: c.image_url ?? null,
    });
  }

  async function uploadCustomerImage(file: File) {
    if (!editCustomer) return;
    setUploading(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setEditCustomer((prev) => (prev ? { ...prev, imageUrl: dataUrl } : prev));
      toast.success("Rasm lokal saqlandi");
    } catch (e) {
      toast.error("Rasm yuklanmadi", { description: (e as Error).message });
    } finally {
      setUploading(false);
    }
  }

  const remove = useMutation({
    mutationFn: (id: string) => deleteLocalCustomer(id),
    onSuccess: (result) => {
      toast.success(
        result === "deleted" ? "Mijoz butunlay o'chirildi" : "Mijoz arxivlandi (tarixi saqlandi)",
      );
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pay = useMutation({
    mutationFn: async () => {
      if (!payCustomer) throw new Error("Mijoz tanlanmagan");
      const amt = Number(payAmount);
      if (!(amt > 0)) throw new Error("Summa to'g'ri kiritilmagan");
      await processLocalDebtPayment({
        customer_id: payCustomer.id,
        amount: amt,
        method: payMethod,
        note: payNote || null,
        idempotency_key: payIdemKey || newIdempotencyKey(),
      });
      return { offline: false };
    },
    onSuccess: () => {
      if (payCustomer) {
        const amt = Number(payAmount);
        const prevDebt = Number(payCustomer.balance || 0);
        const finalDebt = Math.max(0, prevDebt - amt);
        const debtCleared = Math.min(prevDebt, amt);

        toast.success("To'lov qabul qilindi");

        // Telegram Engine v2 va SIM-karta SMS parallel yuboriladi (0 ms kechikishsiz)
        const tgCfg = loadTelegramSettings();
        const localTgLink = getLocalCustomerTelegramLink(payCustomer.id);
        const hasLocalTg = localTgLink?.linkStatus === "linked" && !!localTgLink.telegramChatId;

        if (hasLocalTg && localTgLink.telegramChatId && tgCfg.autoSendPayment !== false) {
          const paymentText = formatPaymentReceiptMessage({
            paymentNumber: payIdemKey.slice(0, 8),
            date: new Date(),
            paymentMethod: payMethod === "cash" ? "Naqd" : "Click",
            paymentAmount: amt,
            previousBalance: prevDebt,
            currentBalance: finalDebt,
          });
          void enqueueAndSendTelegramMessage({
            customerId: payCustomer.id,
            customerName: payCustomer.name,
            paymentId: payIdemKey,
            eventType: "payment",
            telegramChatId: localTgLink.telegramChatId,
            formattedText: paymentText,
            idempotencyKey: `pay-${payIdemKey}`,
          }).catch((tgErr) => console.warn("Telegram payment check dispatch error:", tgErr));
        }

        if (autoSmsEnabled && !payCustomer.phone) {
          toast.warning("Mijozning telefon raqami kiritilmagani uchun SMS yuborilmadi");
        }
        void dispatchNasiyaPaymentNotification({
          shopName: "SavdoPro",
          cashierName: profile?.name,
          customerName: payCustomer.name,
          customerPhone: payCustomer.phone ?? undefined,
          paymentNo: payIdemKey,
          amountPaid: amt,
          previousDebt: prevDebt,
          debtCleared,
          finalDebt,
          paymentMethod: payMethod === "cash" ? "Naqd" : "Click",
          note: payNote || undefined,
          skipTelegram: hasLocalTg,
        }).then((res) => {
          if (res.sms) {
            if (res.smsMode === "sms_app") {
              toast.info("SMS ilovasi ochildi — Yuborish tugmasini bosing");
            } else {
              toast.info("SIM-karta orqali to'lov SMS jo'natilmoqda...");
            }
          } else if (autoSmsEnabled && payCustomer.phone && res.errors?.length) {
            toast.error(`SMS xatosi: ${res.errors.join(", ")}`);
          }
        });

        setPaymentSuccess({
          customerName: payCustomer.name,
          customerPhone: payCustomer.phone,
          amountPaid: amt,
          debtCleared,
          remainingDebt: finalDebt,
          paymentMethod: payMethod,
          paymentNo: payIdemKey,
          note: payNote || undefined,
          date: new Date(),
          isOffline: false,
        });
      }

      setPayOpen(false);
      setPayAmount("");
      setPayNote("");
      setPayCustomer(null);
      setPayIdemKey(newIdempotencyKey());
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const { data: aktSales, isLoading: aktSalesLoading } = useQuery({
    queryKey: ["akt-sales", aktSverkaCustomer?.id],
    queryFn: async () => {
      if (!aktSverkaCustomer) return [];
      const list = await listLocalSales({ customerId: aktSverkaCustomer.id });
      return [...list].reverse();
    },
    enabled: !!aktSverkaCustomer,
  });

  const { data: aktPayments, isLoading: aktPaymentsLoading } = useQuery({
    queryKey: ["akt-payments", aktSverkaCustomer?.id],
    queryFn: async () => {
      if (!aktSverkaCustomer) return [];
      const list = await listLocalPayments({ customerId: aktSverkaCustomer.id });
      return [...list].reverse();
    },
    enabled: !!aktSverkaCustomer,
  });

  const { data: aktReturns } = useQuery({
    queryKey: ["akt-returns", aktSverkaCustomer?.id],
    queryFn: async () => {
      if (!aktSverkaCustomer) return [];
      return listLocalReturns({ customerId: aktSverkaCustomer.id });
    },
    enabled: !!aktSverkaCustomer,
  });

  const aktLedger = useMemo(() => {
    if (!aktSverkaCustomer) return { items: [], totalDebit: 0, totalCredit: 0, finalBalance: 0 };
    const list: Array<{
      date: string;
      rawDate: number;
      type: "sale" | "payment";
      title: string;
      docNo?: string;
      debit: number;
      credit: number;
      balance: number;
    }> = [];

    const opening = Number(aktSverkaCustomer.opening_balance ?? 0);
    let running = opening;

    if (opening !== 0) {
      list.push({
        date: "Boshlang'ich",
        rawDate: 0,
        type: "sale",
        title: "Boshlang'ich qoldiq",
        debit: opening > 0 ? opening : 0,
        credit: opening < 0 ? -opening : 0,
        balance: running,
      });
    }

    (aktSales ?? []).forEach((s) => {
      if (s.status && s.status !== "completed") return;
      const saleTotal = Number(s.total_sale ?? 0);
      const salePaid = Number(s.amount_paid ?? 0);
      list.push({
        date: fmtDate(s.created_at),
        rawDate: new Date(s.created_at).getTime(),
        type: "sale",
        title: `Xarid (№ ${s.id.slice(0, 6)})`,
        docNo: s.id.slice(0, 6),
        debit: saleTotal,
        credit: salePaid,
        balance: running,
      });
    });

    (aktPayments ?? []).forEach((p) => {
      if (!p.sale_id) {
        const amt = Number(p.amount ?? 0);
        list.push({
          date: fmtDate(p.created_at),
          rawDate: new Date(p.created_at).getTime(),
          type: "payment",
          title: `Qarz to'lovi (${p.method})`,
          docNo: p.id.slice(0, 6),
          debit: 0,
          credit: amt,
          balance: running,
        });
      }
    });

    (aktReturns ?? []).forEach((r) => {
      if (r.refund_method === "debt_reduce") {
        const amt = Number(r.total_return ?? 0);
        list.push({
          date: fmtDate(r.created_at),
          rawDate: new Date(r.created_at).getTime(),
          type: "payment",
          title: `Vozvrat (qaytarish · ${r.items.length} xil)`,
          docNo: r.id.slice(0, 6),
          debit: 0,
          credit: amt,
          balance: running,
        });
      }
    });

    list.sort((a, b) => a.rawDate - b.rawDate);

    let bal = opening;
    let totalDebit = opening > 0 ? opening : 0;
    let totalCredit = opening < 0 ? -opening : 0;

    list.forEach((item) => {
      if (item.rawDate !== 0) {
        bal += item.debit - item.credit;
        totalDebit += item.debit;
        totalCredit += item.credit;
        item.balance = bal;
      }
    });

    return {
      items: list,
      totalDebit,
      totalCredit,
      finalBalance: Number(aktSverkaCustomer.balance ?? bal),
    };
  }, [aktSverkaCustomer, aktSales, aktPayments, aktReturns]);

  const handleShareAktTelegram = () => {
    if (!aktSverkaCustomer) return;
    const nowStr = new Date().toLocaleDateString("uz-UZ");
    const msg = [
      `📄 SAVDOPRO — AKT SVERKA`,
      `━━━━━━━━━━━━━━━━━━━`,
      `👤 Mijoz: ${aktSverkaCustomer.name}`,
      `📅 Holati: ${nowStr}`,
      `━━━━━━━━━━━━━━━━━━━`,
      `Jami olingan qarz: ${fmtMoney(aktLedger.totalDebit)}`,
      `Jami to'langan summa: ${fmtMoney(aktLedger.totalCredit)}`,
      `━━━━━━━━━━━━━━━━━━━`,
      `📌 HOZIRGI QARZ QOLDIG'I: ${fmtMoney(aktLedger.finalBalance)}`,
      `━━━━━━━━━━━━━━━━━━━`,
      `Xaridingiz uchun rahmat!`,
    ].join("\n");

    void navigator.clipboard.writeText(msg);
    toast.success("Akt sverka xabari nusxalandi!", { description: "Telegramga yuborishingiz mumkin" });
    window.open(`https://t.me/share/url?url=&text=${encodeURIComponent(msg)}`, "_blank");
  };

  const handlePrintAkt = () => {
    if (!aktSverkaCustomer) return;
    printAktSverka(
      aktSverkaCustomer.name,
      aktLedger.items,
      aktLedger.finalBalance,
      new Date().toLocaleDateString("uz-UZ"),
    );
  };

  const { data: history } = useQuery({
    queryKey: ["customer-payments", payCustomer?.id],
    queryFn: async () => {
      if (!payCustomer) return [];
      return (await listLocalPayments({ customerId: payCustomer.id })).slice(0, 20);
    },
    enabled: !!payCustomer,
  });

  // Quick view data
  const quickCustomer = (customers ?? []).find((c) => c.id === quickId) ?? null;
  const { data: quickSales } = useQuery({
    queryKey: ["quick-sales", quickId],
    queryFn: async () =>
      (await listLocalSales({ customerId: quickId!, includeRolledBack: true })).slice(0, 10),
    enabled: !!quickId,
  });
  const { data: quickPayments } = useQuery({
    queryKey: ["quick-payments", quickId],
    queryFn: async () =>
      (await listLocalPayments({ customerId: quickId! })).slice(0, 20),
    enabled: !!quickId,
  });
  const { data: quickReturns } = useQuery({
    queryKey: ["quick-returns", quickId],
    queryFn: async () => await listLocalReturns({ customerId: quickId! }),
    enabled: !!quickId,
  });

  const updatePay = useMutation({
    mutationFn: async () => {
      if (!editPay) return;
      await updateLocalDebtPayment(
        editPay.id,
        Number(editPay.amount),
        (editPay.method as "cash" | "click") || "cash",
        editPay.note || null
      );
    },
    onSuccess: () => {
      toast.success("To'lov yangilandi, qarz qoldig'i qayta hisoblandi");
      setEditPay(null);
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deletePay = useMutation({
    mutationFn: (pid: string) => deleteLocalDebtPayment(pid),
    onSuccess: () => {
      toast.success("O'chirildi, qarz qoldig'i qayta hisoblandi");
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rollbackSale = useMutation({
    mutationFn: (sid: string) => rollbackOrDeleteLocalSale(sid, false),
    onSuccess: () => {
      toast.success("Sotuv bekor qilindi");
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openPayFor = (c: { id: string; name: string; balance: number | string; phone?: string | null }) => {
    const balance = Number(c.balance);
    setPayCustomer({ id: c.id, name: c.name, balance, phone: c.phone ?? null });
    setPayAmount(balance > 0 ? String(balance) : "");
    setPayMethod("cash");
    setPayNote("");
    setPayIdemKey(newIdempotencyKey());
    setPayOpen(true);
  };

  const todayIso = localDateISO();
  const [todayFromMs, todayToMs] = useMemo(() => dayBoundsMs(todayIso), [todayIso]);

  const { data: todaySalesList = [] } = useQuery({
    queryKey: ["customers-visited-sales", todayIso],
    queryFn: () => listLocalSales({ fromTs: todayFromMs, toTs: todayToMs }),
  });

  const { data: todayPaysList = [] } = useQuery({
    queryKey: ["customers-visited-pays", todayIso],
    queryFn: () => listLocalPayments({ fromTs: todayFromMs, toTs: todayToMs }),
  });

  const visitedTodayIds = useMemo(() => {
    const s = new Set<string>();
    for (const x of todaySalesList) if (x.customer_id) s.add(x.customer_id);
    for (const p of todayPaysList) if (p.customer_id) s.add(p.customer_id);
    return s;
  }, [todaySalesList, todayPaysList]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim();
    const baseList = q ? rankCustomersSmart(customers ?? [], q).map((r) => r.item) : (customers ?? []);
    const matchedByBalance = baseList.filter((c) => {
      const bal = Number(c.balance || 0);
      const limit = Number(c.credit_limit ?? 0);
      const isDueToday =
        bal > 0 &&
        ((limit > 0 && bal > limit) || Boolean(c.debt_promise_date && c.debt_promise_date <= todayIso));
      if (balanceFilter === "due_today") return isDueToday;
      if (balanceFilter === "unvisited_today") return !visitedTodayIds.has(c.id);
      if (balanceFilter === "debtors") return bal > 0;
      if (balanceFilter === "credit") return bal < 0;
      if (balanceFilter === "settled") return bal === 0;
      return true;
    });
    if (!q && balanceFilter === "due_today") {
      return [...matchedByBalance].sort((a, b) => Number(b.balance) - Number(a.balance));
    }
    return matchedByBalance;
  }, [customers, deferredSearch, balanceFilter, todayIso, visitedTodayIds]);

  const visibleCustomers = useMemo(
    () => (deferredSearch.trim() ? filtered : filtered.slice(0, visibleLimit)),
    [filtered, visibleLimit, deferredSearch]
  );

  // Inactive customers: no purchase in the last N days
  const [inactiveDays, setInactiveDays] = useState(10);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderFilterDays, setReminderFilterDays] = useState<0 | 15>(0);
  const [sendingBatchReminder, setSendingBatchReminder] = useState(false);

  // Recent sale (with items) per customer — loaded once and reused cleanly across cards & inactive list
  type RecentSale = {
    id: string;
    customer_id: string | null;
    total_sale: number;
    created_at: string;
    sale_items: Array<{
      quantity: number;
      total_price: number;
      products: { name: string } | null;
    }> | null;
  };
  const { data: salesCustomerBundle } = useQuery({
    queryKey: ["customers-last-sale-bundle"],
    queryFn: async () => {
      const data = await listLocalSales();
      const lastDates = new Map<string, string>();
      const lastItems = new Map<string, RecentSale>();
      (data as unknown as RecentSale[]).forEach((s) => {
        if (s.customer_id) {
          if (!lastDates.has(s.customer_id)) lastDates.set(s.customer_id, s.created_at);
          if (!lastItems.has(s.customer_id)) lastItems.set(s.customer_id, s);
        }
      });
      return { lastDates, lastItems };
    },
  });
  const lastSales = salesCustomerBundle?.lastDates;
  const lastSaleByCustomer = salesCustomerBundle?.lastItems;

  const inactiveList = (customers ?? [])
    .map((c) => {
      const last = lastSales?.get(c.id) ?? null;
      const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
      return { ...c, lastSaleAt: last, daysSince: days };
    })
    .filter((c) => c.daysSince === null || c.daysSince >= inactiveDays)
    .sort((a, b) => (b.daysSince ?? 99999) - (a.daysSince ?? 99999));

  return (
    <>
      <PageHeader
        title="Mijozlar"
        description="Mijoz va qarzlarni boshqarish"
        action={
          <div className="flex items-center gap-2 flex-wrap">
            {features.customersAutoSms && (
              <Button
                variant={autoSmsEnabled ? "default" : "outline"}
                size="sm"
                className={cn(
                  "h-9 gap-1.5 text-xs font-medium",
                  autoSmsEnabled && "bg-emerald-600 hover:bg-emerald-700 text-white"
                )}
                onClick={toggleAutoSms}
                title={autoSmsEnabled ? "Avtomatik SIM-karta SMS yoqilgan" : "Avtomatik SIM-karta SMS o'chirilgan"}
              >
                <MessageSquare className="h-4 w-4" />
                <span>{autoSmsEnabled ? "Avto SMS: ON" : "Avto SMS: OFF"}</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 text-xs font-medium"
              onClick={() => setNasiyaSettingsOpen(true)}
              title="Nasiya Xabarnomalari Sozlamasi"
            >
              <Bell className="h-4 w-4 text-primary" />
              <span className="hidden sm:inline">Nasiya xabarlari</span>
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              Yangi mijoz
            </Button>
            <NewCustomerDialog open={open} onOpenChange={setOpen} />
          </div>
        }
      />
      <div className="p-3 lg:p-6 space-y-4 max-w-5xl mx-auto w-full">
        {/* Stats strip */}
        {(() => {
          const all = customers ?? [];
          const debtors = all.filter((c) => Number(c.balance) > 0);
          const dueTodayCount = debtors.filter((c) => {
            const limit = Number(c.credit_limit ?? 0);
            const bal = Number(c.balance);
            return (limit > 0 && bal > limit) || Boolean(c.debt_promise_date && c.debt_promise_date <= todayIso);
          }).length;
          const unvisitedTodayCount = all.filter((c) => !visitedTodayIds.has(c.id)).length;
          const creditors = all.filter((c) => Number(c.balance) < 0);
          const settled = all.filter((c) => Number(c.balance) === 0);
          const totalDebt = debtors.reduce((s, c) => s + Number(c.balance), 0);
          const totalCredit = creditors.reduce((s, c) => s + Math.abs(Number(c.balance)), 0);
          return (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
                <div className="relative overflow-hidden rounded-xl border border-blue-500/20 bg-card p-3 sm:p-4 shadow-sm">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                    <Users className="h-3.5 w-3.5 text-blue-400" /> Jami mijoz
                  </div>
                  <div className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-foreground">{all.length}</div>
                </div>
                <div className="relative overflow-hidden rounded-xl border border-amber-500/25 bg-card p-3 sm:p-4 shadow-sm">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-amber-400/90 font-semibold">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-400" /> Qarzdorlar
                  </div>
                  <div className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-amber-400">
                    {debtors.length}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-1 relative overflow-hidden rounded-xl border border-rose-500/25 bg-card p-3 sm:p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-rose-400/90 font-semibold">
                      <Wallet className="h-3.5 w-3.5 text-rose-400" /> Jami nasiya
                    </div>
                    {creditors.length > 0 && (
                      <span className="text-[10px] font-mono text-cyan-400">
                        Haqdor: {fmtMoney(totalCredit)}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-base sm:text-lg font-bold font-mono tabular-nums text-rose-400 break-words">
                    {fmtMoney(totalDebt)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "all" as const, label: `Hammasi (${all.length})` },
                  { id: "due_today" as const, label: `🔔 Bugungi qarzdor (${dueTodayCount})` },
                  { id: "unvisited_today" as const, label: `📍 Bugun kirilmagan (${unvisitedTodayCount})` },
                  { id: "debtors" as const, label: `Qarzdor (${debtors.length})` },
                  { id: "credit" as const, label: `Haqdor (${creditors.length})` },
                  { id: "settled" as const, label: `Qarzsiz (${settled.length})` },
                ].map((f) => {
                  const active = balanceFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setBalanceFilter(f.id)}
                      className={cn(
                        "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors active:scale-[0.97]",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </>
          );
        })()}

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-md rounded-xl border border-border/60 bg-card p-0.5 flex items-center shadow-sm">
            <Search className="ml-2.5 h-4 w-4 text-muted-foreground shrink-0" />
            <Input
              placeholder="Ism yoki telefon raqami..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border-0 bg-transparent shadow-none pl-2 h-9 text-sm focus-visible:ring-0 focus-visible:ring-offset-0"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => setInactiveOpen(true)} className="rounded-xl border-border/60 bg-card">
            <Clock className="h-3.5 w-3.5 mr-1" /> Faolsiz
            {inactiveList.length > 0 && (
              <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500/15 px-1.5 text-[10px] font-semibold text-amber-400 border border-amber-500/30">
                {inactiveList.length}
              </span>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReminderOpen(true)}
            className="rounded-xl border-sky-500/40 bg-sky-500/10 text-sky-400 hover:bg-sky-500/15"
          >
            <Bell className="h-3.5 w-3.5 mr-1" /> Qarz eslatma
          </Button>
          {features.customersMapRoute && (
            <Button
              variant={mapViewOpen ? "default" : "outline"}
              size="sm"
              onClick={() => setMapViewOpen((v) => !v)}
              className="rounded-xl"
            >
              <MapPin className="h-3.5 w-3.5 mr-1" /> {mapViewOpen ? "Ro'yxat" : "Xarita"}
            </Button>
          )}
        </div>

        {features.customersMapRoute && mapViewOpen ? (
          <Suspense fallback={<div className="h-[340px] rounded-xl border bg-muted/30 animate-pulse" />}>
            <CustomersMapPanel
              customers={filtered}
              visitedTodayIds={visitedTodayIds}
              onSelectCustomer={(cid) => setQuickId(cid)}
              onPayCustomer={(cust) => openPayFor(cust)}
            />
          </Suspense>
        ) : (
        <>

        {/* Distinct 2-row mobile customer cards — full readable name, full debt strip, isolated card shell */}
        <div className="grid sm:hidden gap-3 pb-24">
          {visibleCustomers.map((c, idx) => {
            const bal = Number(c.balance);
            const limit = Number(c.credit_limit ?? 0);
            const isOverLimit = limit > 0 && bal > limit;
            const initials =
              c.name
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join("")
                .toUpperCase() || c.name.slice(0, 2).toUpperCase();
            const last = lastSaleByCustomer?.get(c.id);
            const phoneDigits = c.phone ? c.phone.replace(/[^0-9]/g, "") : "";

            return (
              <div
                key={c.id}
                className={cn(
                  "relative rounded-2xl border-[1.5px] bg-card shadow-sm overflow-hidden transition-colors duration-150",
                  bal > 0
                    ? isOverLimit
                      ? "border-rose-500/50"
                      : "border-amber-500/40"
                    : bal < 0
                      ? "border-cyan-500/40"
                      : "border-border/80",
                )}
              >
                {/* Strong left semantic indicator bar */}
                <div
                  className={cn(
                    "absolute top-0 left-0 bottom-0 w-1.5",
                    bal > 0
                      ? isOverLimit
                        ? "bg-rose-500"
                        : "bg-amber-400"
                      : bal < 0
                        ? "bg-cyan-400"
                        : "bg-slate-600/60",
                  )}
                />

                {/* Clickable customer body: full name + phone + dedicated full balance panel */}
                <button
                  type="button"
                  onClick={() => setQuickId(c.id)}
                  className="w-full text-left pl-4 pr-3 pt-3 pb-2.5 active:bg-accent/30 transition-colors"
                >
                  <div className="flex items-start gap-2.5">
                    {features.customersShopPhotos && c.image_url ? (
                      <img
                        src={c.image_url}
                        alt={c.name}
                        loading="lazy"
                        decoding="async"
                        className="shrink-0 h-10 w-10 rounded-xl object-cover border border-border/60"
                      />
                    ) : (
                      <div
                        className={cn(
                          "shrink-0 flex h-10 w-10 items-center justify-center rounded-xl text-xs font-bold font-mono",
                          bal > 0
                            ? isOverLimit
                              ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                              : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                            : bal < 0
                              ? "bg-cyan-500/15 text-cyan-400 border border-cyan-500/30"
                              : "bg-muted/70 text-muted-foreground border border-border/50",
                        )}
                      >
                        {initials}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[15px] font-bold leading-snug text-foreground break-words">
                          <span className="text-[11px] font-mono text-muted-foreground mr-1.5">#{idx + 1}</span>
                          {c.name}
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                      </div>
                      {(c.phone || (features.customersMapRoute && c.latitude != null && c.longitude != null) || (features.customersDebtPromise && bal > 0 && c.debt_promise_date)) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-mono">
                          {c.phone && <span>{c.phone}</span>}
                          {features.customersMapRoute && c.latitude != null && c.longitude != null && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-sans font-medium text-emerald-400">
                              <MapPin className="h-3 w-3" /> GPS
                            </span>
                          )}
                          {features.customersDebtPromise && bal > 0 && c.debt_promise_date && (
                            <span
                              className={cn(
                                "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-sans font-semibold",
                                c.debt_promise_date <= localDateISO()
                                  ? "bg-rose-500/15 text-rose-400"
                                  : "bg-sky-500/15 text-sky-400"
                              )}
                            >
                              <Clock className="h-2.5 w-2.5" /> Va'da: {c.debt_promise_date}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Dedicated Balance & Status panel — never overlaps buttons or cuts off sums */}
                  <div
                    className={cn(
                      "mt-2.5 rounded-xl border px-3 py-2 flex items-center justify-between gap-2",
                      bal > 0
                        ? isOverLimit
                          ? "bg-rose-500/10 border-rose-500/30"
                          : "bg-amber-500/10 border-amber-500/25"
                        : bal < 0
                          ? "bg-cyan-500/10 border-cyan-500/25"
                          : "bg-muted/40 border-border/50",
                    )}
                  >
                    <div className="min-w-0 space-y-1">
                      <div>
                        {bal === 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-background/70 text-muted-foreground border border-border/60">
                            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" /> Qarzsiz
                          </span>
                        ) : bal > 0 ? (
                          isOverLimit ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" /> Limitdan oshgan
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> Nasiyada
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
                            Haqdor (Avans)
                          </span>
                        )}
                      </div>
                      {last && (
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1 font-mono">
                          <ShoppingCart className="h-3 w-3 shrink-0" />
                          <span>Oxirgi: {last.sale_items?.length ?? 0} ta · {fmtMoney(last.total_sale)}</span>
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                        {bal > 0 ? "Qarzi" : bal < 0 ? "Avansi" : "Balans"}
                      </div>
                      <div
                        className={cn(
                          "text-[15px] font-mono font-extrabold tabular-nums whitespace-nowrap",
                          bal > 0
                            ? isOverLimit
                              ? "text-rose-400"
                              : "text-amber-400"
                            : bal < 0
                              ? "text-cyan-400"
                              : "text-foreground/80",
                        )}
                      >
                        {fmtMoney(Math.abs(bal))}
                      </div>
                    </div>
                  </div>
                </button>

                {/* Separate bottom action row — clean touch targets, zero overlap */}
                <div className="pl-3.5 pr-3 py-2 border-t border-border/60 bg-muted/25 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void updateLocalCustomer(c.id, { pinned: !c.pinned }).then(() => qc.invalidateQueries())}
                      className={cn(
                        "inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors active:scale-95",
                        c.pinned
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-400"
                          : "border-border/70 bg-background/70 text-muted-foreground"
                      )}
                      aria-label={c.pinned ? "Sevimlidan olish" : "Tepaga qotirish"}
                      title={c.pinned ? "Sevimlidan olish" : "Tepaga qotirish ⭐"}
                    >
                      <Star className={cn("h-3.5 w-3.5", c.pinned && "fill-amber-400")} />
                    </button>
                    {c.phone && (
                      <>
                        <a
                          href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 transition-colors active:scale-95"
                          aria-label="Qo'ng'iroq"
                          title="Qo'ng'iroq qilish"
                        >
                          <Phone className="h-3.5 w-3.5" />
                        </a>
                        {features.customersAutoSms && (
                        <button
                          type="button"
                          onClick={() => {
                            const smsText =
                              bal > 0
                                ? `SavdoPro: Hurmatli ${c.name}, joriy qarzingiz ${fmtMoney(bal)}. To'lov uchun rahmat!`
                                : bal < 0
                                  ? `SavdoPro: Hurmatli ${c.name}, sizda ${fmtMoney(Math.abs(bal))} avans (haqdorlik) mavjud.`
                                  : `SavdoPro: Hurmatli ${c.name}, hisob-kitobingiz toza (0 so'm).`;
                            const res = sendDeviceSms(c.phone!, smsText, false);
                            if (!res.ok) toast.error(res.error || "SMS yuborib bo'lmadi");
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400 transition-colors active:scale-95"
                          aria-label="SMS yuborish"
                          title="SIM-kartadan SMS yuborish"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setLinkCustomer({ id: c.id, name: c.name, phone: c.phone })}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400 transition-colors active:scale-95"
                      aria-label="Telegram botga ulash"
                      title="Telegram botga ulash"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAktSverkaCustomer(c)}
                      className="inline-flex h-8 px-2 items-center justify-center gap-1 rounded-xl border border-border/70 bg-background/70 text-[11px] font-medium text-foreground/85 transition-colors active:scale-95"
                      title="Akt sverka"
                    >
                      <FileText className="h-3.5 w-3.5 text-primary" />
                      <span>Akt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReturnCustomer({ id: c.id, name: c.name, balance: Number(c.balance) })}
                      className="inline-flex h-8 px-2 items-center justify-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/10 text-[11px] font-medium text-amber-600 dark:text-amber-400 transition-colors active:scale-95"
                      title="Tovar qaytarish (Vozvrat)"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Vozvrat</span>
                    </button>
                    {features.customersMapRoute && c.latitude != null && c.longitude != null && (
                      <a
                        href={mapsUrl(c.latitude, c.longitude)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 transition-colors active:scale-95"
                        aria-label="Xaritada ochish"
                        title="Xaritada yo'l ko'rsatish"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openPayFor(c)}
                    className="inline-flex h-8 px-3 items-center justify-center rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-sm transition-colors active:scale-95 shrink-0 ml-auto"
                  >
                    <Wallet className="h-3.5 w-3.5 mr-1" /> To'lov
                  </button>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="rounded-xl border border-border/60 bg-card/60 p-10 text-center text-sm text-muted-foreground">
              {balanceFilter === "all" && !search ? "Mijozlar yo'q" : "Bu filtr bo'yicha mijoz topilmadi"}
            </div>
          )}
          {!deferredSearch.trim() && filtered.length > visibleCustomers.length && (
            <div className="flex justify-center pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setVisibleLimit((v) => v + 50)}>
                Yana ko'rsatish ({filtered.length - visibleCustomers.length} ta qoldi)
              </Button>
            </div>
          )}
        </div>

        {/* Desktop table */}
        <div className="hidden sm:block rounded-xl border border-border/60 bg-card overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[620px]">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground border-b border-border/50">
                <tr>
                  <th className="px-4 py-3 text-left">Ism</th>
                  <th className="px-4 py-3 text-left">Holat</th>
                  <th className="px-4 py-3 text-left hidden sm:table-cell">Aloqa</th>
                  <th className="px-4 py-3 text-right">Qarz balansi</th>
                  <th className="px-4 py-3 w-28 text-right">Amallar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {visibleCustomers.map((c) => {
                  const bal = Number(c.balance);
                  const limit = Number(c.credit_limit ?? 0);
                  const isOverLimit = limit > 0 && bal > limit;
                  const phoneDigits = c.phone ? c.phone.replace(/[^0-9]/g, "") : "";

                  return (
                    <tr key={c.id} className="hover:bg-accent/30 transition-colors">
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setQuickId(c.id)}
                            className="flex items-center gap-2 hover:text-primary text-left transition-colors"
                          >
                            {features.customersShopPhotos && c.image_url ? (
                              <img
                                src={c.image_url}
                                alt={c.name}
                                className="h-8 w-8 rounded-lg object-cover border border-border/60 shrink-0"
                              />
                            ) : (
                              <div className="h-8 w-8 rounded-lg bg-accent/60 flex items-center justify-center text-muted-foreground shrink-0">
                                <User className="h-3.5 w-3.5" />
                              </div>
                            )}
                            <span className="font-semibold break-words leading-snug">{c.name}</span>
                            <ChevronRight className="h-3 w-3 text-muted-foreground" />
                          </button>
                          {features.customersMapRoute && c.latitude != null && c.longitude != null && (
                            <a
                              href={mapsUrl(c.latitude, c.longitude)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                              title="Do'kon lokatsiyasini xaritada ochish"
                            >
                              <MapPin className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {bal === 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted/60 text-muted-foreground border border-border/50">
                            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" /> Qarzsiz
                          </span>
                        ) : bal > 0 ? (
                          isOverLimit ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30 animate-pulse">
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> Limitdan oshgan
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/25">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> Nasiyada
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/25">
                            Haqdor
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground hidden sm:table-cell">
                        {c.phone ? (
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                            <span>{c.phone}</span>
                            <a
                              href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary transition-colors"
                              aria-label="Qo'ng'iroq"
                              title="Qo'ng'iroq"
                            >
                              <Phone className="h-3 w-3" />
                            </a>
                            {phoneDigits && (
                              <a
                                href={`https://t.me/+${phoneDigits}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 transition-colors"
                                aria-label="Telegram"
                                title="Telegram"
                              >
                                <MessageSquare className="h-3 w-3" />
                              </a>
                            )}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-mono font-bold whitespace-nowrap text-sm",
                          bal > 0
                            ? isOverLimit
                              ? "text-rose-400"
                              : "text-amber-400"
                            : bal < 0
                              ? "text-cyan-400"
                              : "text-muted-foreground",
                        )}
                      >
                        {fmtMoney(bal)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className={cn("h-7 w-7 rounded-lg", c.pinned ? "text-amber-400" : "text-muted-foreground")}
                            onClick={() => void updateLocalCustomer(c.id, { pinned: !c.pinned }).then(() => qc.invalidateQueries())}
                            title={c.pinned ? "Sevimlidan olish" : "Tepaga qotirish ⭐"}
                          >
                            <Star className={cn("h-3.5 w-3.5", c.pinned && "fill-amber-400")} />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 rounded-lg border-sky-500/30 text-sky-400 hover:bg-sky-500/10"
                            onClick={() => setLinkCustomer({ id: c.id, name: c.name, phone: c.phone })}
                            title="Telegram botga ulash (QR-kod va havola)"
                          >
                            <Send className="h-3 w-3 mr-1" /> Telegram
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 rounded-lg border-primary/30 text-primary hover:bg-primary/10"
                            onClick={() => setAktSverkaCustomer(c)}
                            title="Akt sverka (solishtirma dalolatnoma)"
                          >
                            <FileText className="h-3 w-3 mr-1" /> Akt
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 rounded-lg border-amber-500/30 text-amber-400 hover:bg-amber-500/10"
                            onClick={() => setReturnCustomer({ id: c.id, name: c.name, balance: Number(c.balance) })}
                            title="Tovar qaytarish (Vozvrat)"
                          >
                            <RotateCcw className="h-3 w-3 mr-1" /> Vozvrat
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 rounded-lg border-border/70 hover:border-primary/40"
                            onClick={() => openPayFor(c)}
                          >
                            <Wallet className="h-3 w-3 mr-1 text-primary" /> To'lov
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 rounded-lg"
                            onClick={() => openEditFor(c as Parameters<typeof openEditFor>[0])}
                            aria-label="Tahrirlash"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7 rounded-lg text-rose-400 hover:text-rose-300" onClick={() => setRemoveId(c.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                      Mijozlar yo'q
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!deferredSearch.trim() && filtered.length > visibleCustomers.length && (
            <div className="border-t border-border/50 p-3 flex justify-center">
              <Button type="button" variant="outline" size="sm" onClick={() => setVisibleLimit((v) => v + 50)}>
                Yana ko'rsatish ({filtered.length - visibleCustomers.length} ta qoldi)
              </Button>
            </div>
          )}
        </div>
        </>
        )}
      </div>

      {/* Quick view modal */}
      <Dialog open={!!quickId} onOpenChange={(v) => !v && setQuickId(null)}>
        <DialogContent className="max-w-lg p-0 gap-0 overflow-hidden">
          {quickCustomer && (
            <>
              <DialogHeader className="px-3 pt-3 pb-2 border-b">
                <div className="flex items-center gap-2.5">
                  {(quickCustomer as { image_url?: string | null }).image_url ? (
                    <img
                      src={(quickCustomer as { image_url?: string | null }).image_url ?? ""}
                      alt={quickCustomer.name}
                      onClick={() =>
                        setPreviewImage(
                          (quickCustomer as { image_url?: string | null }).image_url ?? null,
                        )
                      }
                      className="h-9 w-9 shrink-0 rounded-full object-cover border cursor-zoom-in hover:ring-2 hover:ring-primary/40 transition"
                    />
                  ) : (
                    <div
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold uppercase",
                        Number(quickCustomer.balance) > 0
                          ? "bg-warning/15 text-warning"
                          : "bg-accent text-foreground",
                      )}
                    >
                      {quickCustomer.name.slice(0, 2)}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <DialogTitle className="text-sm text-left truncate">
                      {quickCustomer.name}
                    </DialogTitle>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {quickCustomer.phone || "Telefon yo'q"}
                    </div>
                    {(quickCustomer as { address?: string | null }).address && (
                      <div className="text-[11px] text-muted-foreground truncate">
                        {(quickCustomer as { address?: string | null }).address}
                      </div>
                    )}
                    {(() => {
                      const c = quickCustomer as {
                        latitude?: number | null;
                        longitude?: number | null;
                      };
                      return c.latitude != null && c.longitude != null ? (
                        <a
                          href={mapsUrl(c.latitude, c.longitude)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-primary inline-flex items-center gap-1 mt-0.5"
                        >
                          <Navigation className="h-3 w-3" /> Yo'l ko'rsatish
                        </a>
                      ) : null;
                    })()}
                  </div>
                  {quickCustomer.phone && (
                    <div className="flex gap-1 shrink-0">
                      <a
                        href={`tel:${quickCustomer.phone.replace(/[^+\d]/g, "")}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border bg-card hover:bg-accent"
                        title="Telefon qilish"
                      >
                        <Phone className="h-3 w-3 text-success" />
                      </a>
                      <a
                        href={`sms:${quickCustomer.phone.replace(/[^+\d]/g, "")}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border bg-card hover:bg-accent"
                        title="SMS yuborish"
                      >
                        <MessageSquare className="h-3 w-3 text-primary" />
                      </a>
                      <a
                        href={`https://t.me/+${quickCustomer.phone.replace(/[^\d]/g, "")}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400"
                        title="Telegram orqali yozish"
                      >
                        <Send className="h-3 w-3" />
                      </a>
                    </div>
                  )}
                </div>
              </DialogHeader>

              <div className="p-3 space-y-2.5 max-h-[75vh] overflow-y-auto">
                {/* Telegram Bot bog'lanish statusi */}
                {(() => {
                  const tgLink = getLocalCustomerTelegramLink(quickCustomer.id);
                  const isLinked = tgLink?.linkStatus === "linked" || (quickCustomer.phone && !!getCustomerTelegramChatId(quickCustomer.phone));
                  return (
                    <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="h-6 w-6 rounded-md bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400 shrink-0">
                          <Send className="h-3 w-3" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-[10px] text-muted-foreground uppercase tracking-wider">Telegram bot (Lichka chek)</div>
                          {isLinked ? (
                            <div className="text-emerald-500 font-semibold text-[11px] flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Ulangan (chek avto-boradi)
                            </div>
                          ) : (
                            <div className="text-muted-foreground text-[11px] flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" /> Hali ulanmagan
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isLinked && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/15 gap-1 font-medium"
                            onClick={() => {
                              void sendCustomerFullHistoryToTelegram(quickCustomer.id).then((r) => {
                                if (r.ok) toast.success("To'liq tarix Telegramga yuborildi!");
                                else toast.error(r.error || "Yuborishda xatolik");
                              });
                            }}
                            title="Mijozga butun xarid va to'lovlar tarixini yuborish"
                          >
                            <History className="h-3 w-3" /> Tarix
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-[11px] border-sky-500/40 text-sky-400 hover:bg-sky-500/15 gap-1.5 font-medium"
                          onClick={() => {
                            const target = {
                              id: quickCustomer.id,
                              name: quickCustomer.name,
                              phone: quickCustomer.phone,
                            };
                            setQuickId(null);
                            setLinkCustomer(target);
                          }}
                        >
                          <QrCode className="h-3 w-3" /> {isLinked ? "Ulangan" : "Telegramni ulash"}
                        </Button>
                      </div>
                    </div>
                  );
                })()}
                {/* Balance + actions */}
                {(() => {
                  const extOffset = Number(quickCustomer.external_balance_offset || 0);
                  const openBal = Number(quickCustomer.opening_balance || 0);
                  const retDebtSum = (quickReturns ?? [])
                    .filter((r) => r.refund_method === "debt_reduce")
                    .reduce((a, r) => a + Number(r.total_return || 0), 0);
                  const hasBreakdown =
                    Math.abs(extOffset) > 0.01 || Math.abs(openBal) > 0.01 || retDebtSum > 0;
                  return (
                    <div
                      className={cn(
                        "rounded-lg border p-2.5 space-y-1.5",
                        Number(quickCustomer.balance) > 0
                          ? "border-warning/30 bg-warning/5"
                          : "bg-muted/30",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            Joriy qarz
                          </div>
                          <div
                            className={cn(
                              "text-base font-mono font-bold",
                              Number(quickCustomer.balance) > 0
                                ? "text-amber-600 dark:text-amber-400"
                                : Number(quickCustomer.balance) < 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "",
                            )}
                          >
                            {fmtMoney(quickCustomer.balance)}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          className="h-8 px-2.5 text-xs"
                          onClick={() => {
                            openPayFor(quickCustomer);
                            setQuickId(null);
                          }}
                        >
                          <Wallet className="h-3.5 w-3.5" /> To&apos;lov
                        </Button>
                      </div>
                      {hasBreakdown && (
                        <div className="border-t border-border/50 pt-1.5 text-[10px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                          {Math.abs(openBal) > 0.01 && <span>Boshlang&apos;ich: {fmtMoney(openBal)}</span>}
                          {retDebtSum > 0 && (
                            <span className="text-amber-700 dark:text-amber-300">
                              Vozvrat: -{fmtMoney(retDebtSum)}
                            </span>
                          )}
                          {Math.abs(extOffset) > 0.01 && (
                            <span className="text-sky-700 dark:text-sky-300">
                              Boshqa kassa / tuzatish: {extOffset > 0 ? `+${fmtMoney(extOffset)}` : fmtMoney(extOffset)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Qarz va'da sanasi */}
                {features.customersDebtPromise && Number(quickCustomer.balance) > 0 && (
                  <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-400" />
                        Qarz berish va'dasi:
                      </span>
                      <span className="font-mono text-[11px] text-amber-300">
                        {quickCustomer.debt_promise_date || "Belgilanmagan"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 3, 7].map((days) => {
                        const targetIso = localDateISO(undefined, days);
                        return (
                          <Button
                            key={days}
                            type="button"
                            size="sm"
                            variant={quickCustomer.debt_promise_date === targetIso ? "default" : "outline"}
                            className="h-7 px-2 text-[11px]"
                            onClick={() => {
                              void updateLocalCustomer(quickCustomer.id, { debt_promise_date: targetIso }).then(() => {
                                void qc.invalidateQueries({ queryKey: ["customers"] });
                                toast.success(`Va'da sanasi saqlandi: ${targetIso}`);
                              });
                            }}
                          >
                            +{days} kun
                          </Button>
                        );
                      })}
                      <Input
                        type="date"
                        value={promiseDateInput || quickCustomer.debt_promise_date || ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPromiseDateInput(v);
                          if (v) {
                            void updateLocalCustomer(quickCustomer.id, { debt_promise_date: v }).then(() => {
                              void qc.invalidateQueries({ queryKey: ["customers"] });
                              toast.success(`Va'da sanasi saqlandi: ${v}`);
                            });
                          }
                        }}
                        className="h-7 w-32 text-[11px]"
                      />
                      {quickCustomer.debt_promise_date && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px] text-muted-foreground"
                          onClick={() => {
                            setPromiseDateInput("");
                            void updateLocalCustomer(quickCustomer.id, { debt_promise_date: null }).then(() => {
                              void qc.invalidateQueries({ queryKey: ["customers"] });
                            });
                          }}
                        >
                          Tozalash
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {/* Action row — icon buttons */}
                <div className="grid grid-cols-4 gap-1.5">
                  <Button variant="outline" size="sm" asChild className="h-8 text-xs px-2">
                    <Link to="/customers/$id" params={{ id: quickCustomer.id }}>
                      <ExternalLink className="h-3 w-3" /> Batafsil
                    </Link>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs px-2 font-medium border-primary/30 text-primary hover:bg-primary/10"
                    onClick={() => {
                      setAktSverkaCustomer(quickCustomer);
                    }}
                  >
                    <FileText className="h-3 w-3 mr-1" /> Akt
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs px-2"
                    onClick={() => {
                      openEditFor(quickCustomer as Parameters<typeof openEditFor>[0]);
                      setQuickId(null);
                    }}
                  >
                    <Pencil className="h-3 w-3" /> Tahrir
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs px-2 text-destructive hover:text-destructive"
                    onClick={() => {
                      setRemoveId(quickCustomer.id);
                      setQuickId(null);
                    }}
                  >
                    <Trash2 className="h-3 w-3" /> O'chir
                  </Button>
                </div>
                {isSuperAdmin && (customers?.length ?? 0) > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full h-8 text-xs gap-1.5 border-amber-500/40 text-amber-700 dark:text-amber-300"
                    onClick={() => {
                      setMergeSource({
                        id: quickCustomer.id,
                        name: quickCustomer.name,
                        balance: Number(quickCustomer.balance || 0),
                      });
                      setMergeTargetId("");
                      setQuickId(null);
                    }}
                  >
                    <GitMerge className="h-3.5 w-3.5" /> Dublikat bo&apos;lsa boshqa mijozga birlashtirish
                  </Button>
                )}

                {/* Recent sales — summary + expandable */}
                {(() => {
                  const sales = quickSales ?? [];
                  const completedOnly = sales.filter((s) => s.status !== "rolled_back");
                  const totalSum = completedOnly.reduce((a, s) => a + Number(s.total_sale || 0), 0);
                  const totalQty = completedOnly.reduce((a, s) => {
                    const items =
                      (s as unknown as { sale_items?: Array<{ quantity: number }> }).sale_items ??
                      [];
                    return a + items.reduce((b, it) => b + Number(it.quantity || 0), 0);
                  }, 0);
                  const avgSale = completedOnly.length > 0 ? totalSum / completedOnly.length : 0;
                  return (
                    <div>
                      <div className="flex items-center justify-between mb-1.5 px-0.5 gap-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                          <ShoppingCart className="h-3 w-3" /> Xaridlar ({completedOnly.length})
                        </div>
                        <div className="text-[10px] text-muted-foreground text-right">
                          Jami xarid:{" "}
                          <span className="font-mono font-semibold text-foreground">
                            {fmtMoney(totalSum)}
                          </span>
                        </div>
                      </div>
                      {completedOnly.length > 0 && (
                        <div className="grid grid-cols-3 gap-1.5 mb-2">
                          <div className="rounded-md border bg-muted/30 px-2 py-1.5">
                            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">
                              Dona
                            </div>
                            <div className="text-xs font-mono font-semibold tabular-nums">
                              {totalQty}
                            </div>
                          </div>
                          <div className="rounded-md border bg-muted/30 px-2 py-1.5">
                            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">
                              O&apos;rtacha
                            </div>
                            <div className="text-xs font-mono font-semibold tabular-nums truncate">
                              {fmtMoney(avgSale)}
                            </div>
                          </div>
                          <div className="rounded-md border bg-muted/30 px-2 py-1.5">
                            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">
                              Sotuvlar
                            </div>
                            <div className="text-xs font-mono font-semibold tabular-nums">
                              {completedOnly.length}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="rounded-lg border divide-y overflow-hidden">
                        {sales.map((s) => {
                          const items =
                            (
                              s as unknown as {
                                sale_items?: Array<{
                                  quantity: number;
                                  total_price: number;
                                  products: { name: string } | null;
                                }>;
                              }
                            ).sale_items ?? [];
                          const isOpen = expandedSale === s.id;
                          const itemCount = items.reduce(
                            (a, it) => a + Number(it.quantity || 0),
                            0,
                          );
                          return (
                            <div
                              key={s.id}
                              className={cn(s.status === "rolled_back" && "opacity-50")}
                            >
                              <button
                                onClick={() => setExpandedSale(isOpen ? null : s.id)}
                                className="w-full p-2 flex items-center gap-2 hover:bg-accent/40 text-left"
                              >
                                <ChevronDown
                                  className={cn(
                                    "h-3 w-3 text-muted-foreground shrink-0 transition-transform",
                                    !isOpen && "-rotate-90",
                                  )}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] text-muted-foreground truncate">
                                      {fmtDate(s.created_at)}
                                    </span>
                                    <span className="text-xs font-mono font-semibold shrink-0">
                                      {fmtMoney(s.total_sale)}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2 mt-0.5">
                                    <span className="text-[10px] text-muted-foreground uppercase">
                                      {Number(s.amount_paid || 0) <= 0 && Number(s.remaining_debt || 0) > 0
                                        ? "NASIYA (QARZ)"
                                        : Number(s.remaining_debt || 0) > 0
                                          ? `QISMAN (${s.payment_method ?? "naqd"})`
                                          : s.payment_method === "cash"
                                            ? "NAQD"
                                            : (s.payment_method ?? "—")}{" "}
                                      · {items.length} mahsulot ({itemCount} dona)
                                    </span>
                                    {Number(s.remaining_debt) > 0 && (
                                      <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono shrink-0">
                                        Qarz: {fmtMoney(s.remaining_debt)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </button>
                              {isOpen && (
                                <div className="px-2 pb-2 pl-7 bg-muted/20">
                                  {items.length > 0 ? (
                                    <div className="space-y-0.5 py-1">
                                      {items.map((it, i) => (
                                        <div
                                          key={i}
                                          className="flex items-center justify-between gap-2 text-[11px]"
                                        >
                                          <span className="flex items-center gap-1 min-w-0 truncate">
                                            <Package className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                                            <span className="truncate">
                                              {it.products?.name ?? "—"}
                                            </span>
                                            <span className="text-muted-foreground shrink-0">
                                              × {Number(it.quantity)}
                                            </span>
                                          </span>
                                          <span className="font-mono shrink-0">
                                            {fmtMoney(it.total_price)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-muted-foreground py-1">
                                      Mahsulot yo'q
                                    </div>
                                  )}
                                  <div className="flex items-center gap-1 pt-1 mt-1 border-t">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 px-2 text-[10px]"
                                      asChild
                                    >
                                      <Link to="/sales/$id" params={{ id: s.id }}>
                                        <ExternalLink className="h-3 w-3" /> Ochish
                                      </Link>
                                    </Button>
                                    {isSuperAdmin && s.status === "completed" && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 px-2 text-[10px] text-destructive"
                                        onClick={() => setRollbackId(s.id)}
                                      >
                                        <Trash2 className="h-3 w-3" /> Bekor
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {sales.length === 0 && (
                          <div className="p-4 text-center text-xs text-muted-foreground">
                            Xaridlar yo'q
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Recent payments */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Wallet className="h-3 w-3" /> Oxirgi to'lovlar
                    </div>
                    <span className="text-[10px] text-muted-foreground">
                      {quickPayments?.length ?? 0}
                    </span>
                  </div>
                  <div className="rounded-lg border divide-y">
                    {(quickPayments ?? []).map((p) => (
                      <div key={p.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                            {fmtDate(p.created_at)} · <span className="uppercase">{p.method}</span>
                            <span
                              className={cn(
                                "rounded px-1 py-0.5 text-[9px]",
                                p.sale_id
                                  ? "bg-muted text-muted-foreground"
                                  : "bg-success/15 text-success",
                              )}
                            >
                              {p.sale_id ? "sotuv" : "qarz"}
                            </span>
                          </div>
                          <div className="text-sm font-mono font-semibold">
                            {fmtMoney(p.amount)}
                          </div>
                          {p.note && (
                            <div className="text-[10px] text-muted-foreground truncate">
                              {p.note}
                            </div>
                          )}
                        </div>
                        {isSuperAdmin && !p.sale_id && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              onClick={() =>
                                setEditPay({
                                  id: p.id,
                                  amount: String(p.amount),
                                  note: p.note ?? "",
                                  method: p.method === "click" ? "click" : "cash",
                                })
                              }
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              onClick={() => setDeletePayId(p.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                    {(quickPayments ?? []).length === 0 && (
                      <div className="p-4 text-center text-xs text-muted-foreground">
                        To'lovlar yo'q
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit payment modal */}
      <Dialog open={!!editPay} onOpenChange={(v) => !v && setEditPay(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>To'lovni tahrirlash</DialogTitle>
          </DialogHeader>
          {editPay && (
            <div className="space-y-3">
              <div className="rounded-md bg-muted/50 border p-2.5 text-xs text-muted-foreground">
                Saqlangach mijoz qarz qoldig'i avtomatik qayta hisoblanadi.
              </div>
              <div className="space-y-1.5">
                <Label>Summa</Label>
                <MoneyInput
                  showWords
                  value={editPay.amount}
                  onValueChange={(v) => setEditPay({ ...editPay, amount: v })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>To'lov turi</Label>
                <Select
                  value={editPay.method}
                  onValueChange={(v) => setEditPay({ ...editPay, method: v as "cash" | "click" })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Naqd</SelectItem>
                    <SelectItem value="click">Click</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Izoh</Label>
                <Input
                  value={editPay.note}
                  onChange={(e) => setEditPay({ ...editPay, note: e.target.value })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditPay(null)}>
              Bekor
            </Button>
            <Button onClick={() => updatePay.mutate()} disabled={updatePay.isPending}>
              Saqlash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={payOpen}
        onOpenChange={(v) => {
          setPayOpen(v);
          if (!v) setPayCustomer(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>To'lov — {payCustomer?.name}</DialogTitle>
          </DialogHeader>
          {payCustomer && (
            <div className="space-y-3">
              <div
                className={cn(
                  "rounded-md border p-2.5 text-sm flex justify-between",
                  payCustomer.balance > 0 ? "bg-warning/10 border-warning/30" : "bg-success/10 border-success/30",
                )}
              >
                <span className="text-muted-foreground">
                  {payCustomer.balance > 0 ? "Joriy qarz" : payCustomer.balance < 0 ? "Oldindan to'langan" : "Balans"}
                </span>
                <span className={cn("font-mono font-semibold", payCustomer.balance > 0 ? "text-warning" : "text-success")}>
                  {fmtMoney(Math.abs(payCustomer.balance))}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 items-start">
                <div className="space-y-1.5">
                  <Label>Summa *</Label>
                  <MoneyInput
                    showWords
                    value={payAmount}
                    onValueChange={setPayAmount}
                    placeholder="510 000"
                  />
                  {payCustomer.balance > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(Math.round(payCustomer.balance)))}
                        className="px-1.5 py-0.5 rounded border border-border/70 bg-muted/40 hover:bg-primary/15 text-[10px] font-medium"
                      >
                        To'liq
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(Math.round(payCustomer.balance / 2)))}
                        className="px-1.5 py-0.5 rounded border border-border/70 bg-muted/40 hover:bg-primary/15 text-[10px] font-medium"
                      >
                        50%
                      </button>
                      {payAmount !== "" && (
                        <button
                          type="button"
                          onClick={() => setPayAmount("")}
                          className="px-1.5 py-0.5 rounded border border-border/70 bg-muted/40 hover:bg-destructive/15 text-[10px] text-muted-foreground hover:text-destructive"
                        >
                          Tozalash
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>Usul</Label>
                  <Select
                    value={payMethod}
                    onValueChange={(v) => setPayMethod(v as "cash" | "click")}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Naqd</SelectItem>
                      <SelectItem value="click">Click</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Izoh</Label>
                <Input
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="Ixtiyoriy"
                />
              </div>
              {(history ?? []).length > 0 && (
                <div className="border rounded-md max-h-44 overflow-y-auto">
                  <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-muted-foreground bg-muted/30">
                    Oxirgi to'lovlar
                  </div>
                  <div className="divide-y text-xs">
                    {(history ?? []).map((h) => (
                      <div key={h.id} className="px-3 py-1.5 flex justify-between">
                        <span className="text-muted-foreground">
                          {fmtDate(h.created_at)} · {h.method === "click" ? "Click" : "Naqd"}
                        </span>
                        <span className="font-mono">{fmtMoney(h.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>
              Bekor
            </Button>
            <Button onClick={() => pay.mutate()} disabled={pay.isPending || !payAmount}>
              To'lovni qabul qilish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removeId} onOpenChange={(v) => !v && setRemoveId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mijozni o'chirish?</AlertDialogTitle>
            <AlertDialogDescription>
              Mijoz arxivga ko'chiriladi. Sotuvlar va to'lovlar saqlanib qoladi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (removeId) {
                  const idToRemove = removeId;
                  if (isSafetyPinEnabled()) {
                    setPinAction({
                      label: "Mijozni o'chirish (Boshliq PIN)",
                      run: () => remove.mutate(idToRemove),
                    });
                  } else {
                    remove.mutate(idToRemove);
                  }
                }
                setRemoveId(null);
              }}
            >
              O'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit customer dialog */}
      <Dialog open={!!editCustomer} onOpenChange={(v) => !v && setEditCustomer(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Mijozni tahrirlash</DialogTitle>
          </DialogHeader>
          {editCustomer && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Ism *</Label>
                <Input
                  value={editCustomer.name}
                  onChange={(e) => setEditCustomer({ ...editCustomer, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Telefon</Label>
                <Input
                  value={editCustomer.phone}
                  onChange={(e) => setEditCustomer({ ...editCustomer, phone: e.target.value })}
                  placeholder="+998..."
                />
                <p className="text-[11px] text-muted-foreground">
                  Telegram bot va elektron cheklar aynan shu raqam orqali mijoz lichkasiga avtomatik yuboriladi.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Manzil</Label>
                <Input
                  value={editCustomer.address}
                  onChange={(e) => setEditCustomer({ ...editCustomer, address: e.target.value })}
                  placeholder="Ko'cha, uy..."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Lokatsiya (xaritadan tanlang)</Label>
                <Suspense fallback={<MapFallback />}>
                  <LocationPicker
                    value={
                      editCustomer.lat && editCustomer.lng
                        ? { lat: Number(editCustomer.lat), lng: Number(editCustomer.lng) }
                        : null
                    }
                    onChange={(p) =>
                      setEditCustomer({
                        ...editCustomer,
                        lat: p ? String(p.lat) : "",
                        lng: p ? String(p.lng) : "",
                      })
                    }
                  />
                </Suspense>
              </div>
              <div className="space-y-1.5">
                <Label>Rasm</Label>
                {editCustomer.imageUrl && (
                  <img
                    src={editCustomer.imageUrl}
                    alt=""
                    onClick={() => setPreviewImage(editCustomer.imageUrl)}
                    className="h-40 w-full object-contain bg-muted/40 dark:bg-slate-900/75 p-1 rounded-md border cursor-zoom-in"
                  />
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*,.heic,.heif,.avif,.webp,.bmp,.tif,.tiff,.dng,image/heic,image/heif,image/avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = "";
                    if (f) void uploadCustomerImage(f);
                  }}
                />
                <input
                  ref={cameraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = "";
                    if (f) void uploadCustomerImage(f);
                  }}
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                  >
                    <Upload className="h-4 w-4 mr-1.5" />{" "}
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
                  {editCustomer.imageUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditCustomer({ ...editCustomer, imageUrl: null })}
                    >
                      O'chirish
                    </Button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Qarz limiti</Label>
                <MoneyInput
                  showWords
                  value={editCustomer.creditLimit}
                  onValueChange={(v) =>
                    setEditCustomer({ ...editCustomer, creditLimit: v })
                  }
                  placeholder="0 = limitsiz"
                />
                <p className="text-[11px] text-muted-foreground">
                  Mijoz qarzi shu summadan oshsa, sotuv taqiqlanadi. 0 = limit yo'q.
                </p>
              </div>
              {isSuperAdmin && (
                <div className="space-y-1.5">
                  <Label>Boshlang'ich qarz (ochilish)</Label>
                  <MoneyInput
                    allowNegative
                    showWords
                    value={editCustomer.balance}
                    onValueChange={(v) => setEditCustomer({ ...editCustomer, balance: v })}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Joriy balans = Boshlang'ich qarz + sotuvlar − to'lovlar (avtomatik qayta hisoblanadi).
                  </p>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditCustomer(null)}>
              Bekor
            </Button>
            <Button
              onClick={() => updateCustomer.mutate()}
              disabled={updateCustomer.isPending || !editCustomer?.name.trim()}
            >
              Saqlash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deletePayId} onOpenChange={(v) => !v && setDeletePayId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>To'lovni o'chirish?</AlertDialogTitle>
            <AlertDialogDescription>
              To'lov yozuvi bazadan o'chiriladi va mijoz qarz qoldig'i avtomatik qayta hisoblanadi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Bekor</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!deletePayId) return;
                const pid = deletePayId;
                setDeletePayId(null);
                if (isSafetyPinEnabled()) {
                  setPinAction({ label: "To'lovni o'chirish (Boshliq PIN)", run: () => deletePay.mutate(pid) });
                } else {
                  deletePay.mutate(pid);
                }
              }}
            >
              O'chirish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!rollbackId} onOpenChange={(v) => !v && setRollbackId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sotuvni bekor qilish?</AlertDialogTitle>
            <AlertDialogDescription>
              Sotuv bekor qilinadi, mahsulotlar sklatga qaytariladi va mijoz qarzi to'g'rilanadi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Yo'q</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (rollbackId) {
                  const sid = rollbackId;
                  if (isSafetyPinEnabled()) {
                    setPinAction({
                      label: "Sotuvni bekor qilish (Boshliq PIN)",
                      run: () => rollbackSale.mutate(sid),
                    });
                  } else {
                    rollbackSale.mutate(sid);
                  }
                }
                setRollbackId(null);
              }}
            >
              Ha, bekor qil
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={inactiveOpen} onOpenChange={setInactiveOpen}>
        <DialogContent className="max-w-2xl p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-4 pt-4 pb-3 border-b">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4 text-warning" /> Faolsiz mijozlar
            </DialogTitle>
            <div className="mt-2 flex items-center gap-2 text-xs">
              <Label className="text-xs text-muted-foreground">Kunlar:</Label>
              <Input
                type="number"
                value={inactiveDays}
                onChange={(e) => setInactiveDays(Math.max(1, Number(e.target.value) || 10))}
                className="h-7 w-20 text-xs"
              />
              <span className="text-muted-foreground">dan ko'p vaqt mahsulot olmagan</span>
            </div>
          </DialogHeader>
          <div className="max-h-[70vh] overflow-y-auto divide-y">
            {inactiveList.length === 0 && (
              <div className="p-8 text-center text-sm text-muted-foreground">Hammasi faol</div>
            )}
            {inactiveList.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setInactiveOpen(false);
                  setQuickId(c.id);
                }}
                className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning text-xs font-semibold uppercase">
                  {c.name.slice(0, 2)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{c.name}</div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {c.phone ?? "—"} ·{" "}
                    {c.lastSaleAt
                      ? `oxirgi: ${fmtDate(c.lastSaleAt)}`
                      : "hech qachon sotib olmagan"}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-mono font-semibold text-warning">
                    {c.daysSince === null ? "—" : `${c.daysSince} kun`}
                  </div>
                  {Number(c.balance) > 0 && (
                    <div className="text-[10px] font-mono text-warning">
                      qarz: {fmtMoney(c.balance)}
                    </div>
                  )}
                </div>
                {c.phone && (
                  <a
                    onClick={(e) => e.stopPropagation()}
                    href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border bg-card hover:bg-accent"
                  >
                    <Phone className="h-3.5 w-3.5 text-success" />
                  </a>
                )}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Debtor Reminders Dialog (Telegram bepul + SMS zaxira) */}
      <Dialog open={reminderOpen} onOpenChange={setReminderOpen}>
        <DialogContent className="max-w-2xl p-0 gap-0 overflow-hidden">
          {(() => {
            const allDebtors = (customers ?? [])
              .filter((c) => Number(c.balance || 0) > 0)
              .map((c) => {
                const last = lastSales?.get(c.id) ?? null;
                const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null;
                const localTg = getLocalCustomerTelegramLink(c.id);
                const isTgLinked = localTg?.linkStatus === "linked" && !!localTg.telegramChatId;
                return { ...c, lastSaleAt: last, daysSince: days, isTgLinked };
              })
              .filter((c) => reminderFilterDays === 0 || c.daysSince === null || c.daysSince >= reminderFilterDays)
              .sort((a, b) => Number(b.balance) - Number(a.balance));

            const tgLinkedDebtors = allDebtors.filter((d) => d.isTgLinked);

            const handleBatchTelegramReminders = async () => {
              if (tgLinkedDebtors.length === 0) {
                toast.warning("Ushbu ro'yxatda Telegram botga ulangan qarzdor yo'q");
                return;
              }
              setSendingBatchReminder(true);
              let okCount = 0;
              let failCount = 0;
              for (const d of tgLinkedDebtors) {
                const res = await sendCustomerDebtReminderToTelegram(d.id);
                if (res.ok) okCount++;
                else failCount++;
                await new Promise((r) => setTimeout(r, 150));
              }
              setSendingBatchReminder(false);
              if (okCount > 0) {
                toast.success(`${okCount} ta qarzdorga Telegram eslatma yuborildi`);
              }
              if (failCount > 0) {
                toast.error(`${failCount} ta mijozga yuborishda xatolik`);
              }
            };

            return (
              <>
                <DialogHeader className="px-4 pt-4 pb-3 border-b space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <DialogTitle className="flex items-center gap-2 text-base">
                      <Bell className="h-4 w-4 text-sky-400" /> Qarzdorlarga eslatma ({allDebtors.length})
                    </DialogTitle>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReminderFilterDays(0)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                          reminderFilterDays === 0
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Barcha qarzdorlar
                      </button>
                      <button
                        type="button"
                        onClick={() => setReminderFilterDays(15)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                          reminderFilterDays === 15
                            ? "border-amber-500 bg-amber-500/20 text-amber-300"
                            : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        15+ kun to'lamagan / olmagan
                      </button>
                    </div>
                    <Button
                      size="sm"
                      className="h-7 text-[11px] bg-sky-500 hover:bg-sky-600 text-white gap-1.5"
                      disabled={sendingBatchReminder || tgLinkedDebtors.length === 0}
                      onClick={() => void handleBatchTelegramReminders()}
                    >
                      <Send className="h-3 w-3" />
                      {sendingBatchReminder
                        ? "Yuborilmoqda..."
                        : `Telegramga yuborish (${tgLinkedDebtors.length})`}
                    </Button>
                  </div>
                </DialogHeader>
                <div className="max-h-[65vh] overflow-y-auto divide-y">
                  {allDebtors.length === 0 && (
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      Bu filtr bo'yicha qarzdorlar topilmadi
                    </div>
                  )}
                  {allDebtors.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 px-4 py-2.5 hover:bg-muted/30"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setReminderOpen(false);
                          setQuickId(d.id);
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium truncate">{d.name}</span>
                          {d.isTgLinked ? (
                            <span className="shrink-0 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                              TG ulangan
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              TG yo'q
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          Qarz: <span className="font-mono font-semibold text-warning">{fmtMoney(d.balance)}</span>
                          {d.daysSince !== null ? ` · ${d.daysSince} kun oldin` : ""}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {d.isTgLinked ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] border-sky-500/40 text-sky-400 hover:bg-sky-500/10 gap-1"
                            onClick={() => {
                              void sendCustomerDebtReminderToTelegram(d.id).then((r) => {
                                if (r.ok) toast.success(`${d.name}: Telegram eslatma yuborildi`);
                                else toast.error(r.error || "Xatolik");
                              });
                            }}
                          >
                            <Send className="h-3 w-3" /> TG eslatma
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] border-sky-500/30 text-sky-400 hover:bg-sky-500/10 gap-1"
                            onClick={() => {
                              setLinkCustomer({ id: d.id, name: d.name, phone: d.phone });
                            }}
                          >
                            <QrCode className="h-3 w-3" /> TG ulash
                          </Button>
                        )}
                        {d.phone && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] gap-1"
                            onClick={() => {
                              const smsText = `Hurmatli ${d.name}, do'konimizdagi qarzingiz ${fmtMoney(d.balance)}. Imkon qadar to'lab berishingizni so'raymiz. Rahmat!`;
                              const res = sendDeviceSms(d.phone!, smsText, false);
                              if (res.ok) toast.success("SMS ilovasida ochildi");
                              else toast.error(res.error || "SMS xatosi");
                            }}
                          >
                            <MessageSquare className="h-3 w-3" /> SMS
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Image preview lightbox */}
      <Dialog open={!!previewImage} onOpenChange={(v) => !v && setPreviewImage(null)}>
        <DialogContent className="max-w-3xl p-0 gap-0 overflow-hidden bg-background/95 border-0">
          <DialogHeader className="sr-only">
            <DialogTitle>Rasm</DialogTitle>
          </DialogHeader>
          {previewImage && (
            <img
              src={previewImage}
              alt=""
              className="w-full max-h-[85vh] object-contain"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Nasiya Xabarnomalari Sozlamasi Markazi */}
      <NasiyaSettingsDialog open={nasiyaSettingsOpen} onOpenChange={setNasiyaSettingsOpen} />

      {/* To'lov muvaffaqiyatli qabul qilindi & Tezkor ulashish oynasi */}
      <Dialog open={!!paymentSuccess} onOpenChange={(v) => !v && setPaymentSuccess(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader className="text-center sm:text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 mb-2">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <DialogTitle className="text-lg">
              {paymentSuccess?.isOffline ? "Oflayn to'lov saqlandi ✓" : "To'lov muvaffaqiyatli qabul qilindi ✓"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {paymentSuccess?.isOffline
                ? "Internet mavjud bo'lmagani sababli to'lov xotiraga saqlandi. Aloqa tiklanganda avtomatik yuboriladi."
                : "Nasiya to'lovi rasmiylashtirildi va mijoz hisob-kitobiga kiritildi."}
            </DialogDescription>
          </DialogHeader>

          {paymentSuccess && (
            <div className="space-y-3 pt-1">
              <div className="rounded-xl border border-border/70 bg-card/80 p-3.5 space-y-2 text-sm shadow-sm">
                <div className="flex justify-between items-center text-xs pb-2 border-b border-border/50">
                  <span className="text-muted-foreground">Mijoz:</span>
                  <span className="font-semibold text-foreground">{paymentSuccess.customerName}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">To'langan summa:</span>
                  <span className="font-mono font-bold text-foreground text-sm">{fmtMoney(paymentSuccess.amountPaid)}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">To'lov usuli:</span>
                  <span className="font-semibold uppercase text-xs">{paymentSuccess.paymentMethod}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">Qoplangan qarz:</span>
                  <span className="font-mono text-emerald-400 font-semibold">{fmtMoney(paymentSuccess.debtCleared)}</span>
                </div>
                <div className="flex justify-between items-center text-xs pt-2 border-t border-border/50">
                  <span className="text-muted-foreground font-medium">Qolgan qarz:</span>
                  <span className={cn("font-mono font-bold text-sm", paymentSuccess.remainingDebt > 0 ? "text-amber-400" : "text-emerald-400")}>
                    {fmtMoney(paymentSuccess.remainingDebt)}
                  </span>
                </div>
                {paymentSuccess.paymentNo && (
                  <div className="flex justify-between items-center text-[10px] text-muted-foreground pt-1">
                    <span>Chek №:</span>
                    <span className="font-mono">{paymentSuccess.paymentNo.slice(0, 10)}</span>
                  </div>
                )}
              </div>

              {/* 3 ta tezkor ulashish harakati */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 text-xs flex flex-col items-center justify-center gap-0.5 border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400"
                  onClick={() => {
                    const text = [
                      `SavdoPro — Qarz to'lovi cheki 📄`,
                      `━━━━━━━━━━━━━━━━━━━`,
                      `👤 Mijoz: ${paymentSuccess.customerName}`,
                      `💰 To'landi: ${fmtMoney(paymentSuccess.amountPaid)} (${paymentSuccess.paymentMethod.toUpperCase()})`,
                      `📌 Qolgan qarz: ${fmtMoney(paymentSuccess.remainingDebt)}`,
                      `📅 Sana: ${fmtDate(paymentSuccess.date)}`,
                      `━━━━━━━━━━━━━━━━━━━`,
                      `To'lovingiz uchun rahmat!`,
                    ].join("\n");
                    void navigator.clipboard.writeText(text);
                    toast.success("Telegram xabari nusxalandi!");
                    window.open(`https://t.me/share/url?url=&text=${encodeURIComponent(text)}`, "_blank");
                  }}
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span className="text-[10px]">Telegram</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="h-10 text-xs flex flex-col items-center justify-center gap-0.5 border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400"
                  onClick={() => {
                    const text = `Hurmatli ${paymentSuccess.customerName}, sizdan ${fmtMoney(paymentSuccess.amountPaid)} to'lov qabul qilindi. Qolgan qarz: ${fmtMoney(paymentSuccess.remainingDebt)}. Rahmat!`;
                    const phone = paymentSuccess.customerPhone?.replace(/[^+\d]/g, "") || "";
                    if (phone) {
                      const res = sendDeviceSms(phone, text, false);
                      if (res.ok) toast.success("SMS oynasi ochildi");
                      else toast.error(res.error || "SMS yuborib bo'lmadi");
                    } else {
                      toast.error("Mijozning telefon raqami kiritilmagan");
                    }
                  }}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span className="text-[10px]">SMS</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="h-10 text-xs flex flex-col items-center justify-center gap-0.5"
                  onClick={() => {
                    printDebtPaymentReceipt({
                      shop: "SavdoPro",
                      cashier: profile?.name,
                      customer: paymentSuccess.customerName,
                      amount: paymentSuccess.amountPaid,
                      debtCleared: paymentSuccess.debtCleared,
                      remainingDebt: paymentSuccess.remainingDebt,
                      method: paymentSuccess.paymentMethod === "cash" ? "Naqd" : "Click",
                      receiptNo: paymentSuccess.paymentNo,
                      note: paymentSuccess.note,
                      date: paymentSuccess.date,
                    });
                  }}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span className="text-[10px]">Chek</span>
                </Button>
              </div>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button className="w-full" onClick={() => setPaymentSuccess(null)}>
              Tugatish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Akt Sverka (O'zaro hisob-kitob solishtirma dalolatnomasi) Dialog */}
      <Dialog open={!!aktSverkaCustomer} onOpenChange={(v) => !v && setAktSverkaCustomer(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 gap-0">
          <DialogHeader className="p-4 border-b">
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle className="text-base flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" /> Akt Sverka — {aktSverkaCustomer?.name}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Barcha nasiya savdolar va to'lovlarning xronologik hisob-kitob varaqasi
                </DialogDescription>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleShareAktTelegram}>
                  <Share2 className="h-3.5 w-3.5 mr-1 text-sky-400" /> Telegram
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handlePrintAkt}>
                  <Printer className="h-3.5 w-3.5 mr-1" /> Chop etish
                </Button>
              </div>
            </div>
          </DialogHeader>

          {/* Summary Strip */}
          <div className="p-3 bg-muted/20 border-b grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border bg-card p-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Jami nasiya xarid</div>
              <div className="font-mono font-bold text-xs sm:text-sm text-foreground mt-0.5">
                {fmtMoney(aktLedger.totalDebit)}
              </div>
            </div>
            <div className="rounded-lg border bg-card p-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Jami to'langan</div>
              <div className="font-mono font-bold text-xs sm:text-sm text-emerald-400 mt-0.5">
                {fmtMoney(aktLedger.totalCredit)}
              </div>
            </div>
            <div className="rounded-lg border bg-card p-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Hozirgi qarz</div>
              <div className={cn("font-mono font-bold text-xs sm:text-sm mt-0.5", aktLedger.finalBalance > 0 ? "text-amber-400" : "text-emerald-400")}>
                {fmtMoney(aktLedger.finalBalance)}
              </div>
            </div>
          </div>

          {/* Transactions table */}
          <div className="flex-1 overflow-y-auto p-4">
            {aktSalesLoading || aktPaymentsLoading ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Yuklanmoqda...
              </div>
            ) : aktLedger.items.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Hisob-kitoblar tarixi topilmadi
              </div>
            ) : (
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 border-b text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left">Sana</th>
                      <th className="px-3 py-2 text-left">Operatsiya</th>
                      <th className="px-3 py-2 text-right">Kirim (+)</th>
                      <th className="px-3 py-2 text-right">Chiqim (-)</th>
                      <th className="px-3 py-2 text-right">Qoldiq</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono">
                    {aktLedger.items.map((row, idx) => (
                      <tr key={idx} className="hover:bg-muted/20">
                        <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{row.date}</td>
                        <td className="px-3 py-2 font-sans font-medium text-foreground">{row.title}</td>
                        <td className="px-3 py-2 text-right text-rose-400 font-semibold">
                          {row.debit > 0 ? `+${fmtMoney(row.debit)}` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-400 font-semibold">
                          {row.credit > 0 ? `-${fmtMoney(row.credit)}` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-foreground">
                          {fmtMoney(row.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <DialogFooter className="p-3 border-t bg-muted/10 flex justify-between items-center sm:justify-between">
            <div className="text-[11px] text-muted-foreground">
              SavdoPro tizimida qayd etilgan rasmiy dalolatnoma
            </div>
            <Button variant="outline" size="sm" onClick={() => setAktSverkaCustomer(null)}>
              Yopish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Telegram Botga Ulash (QR-kod va bir martalik maxfiy havola modali) */}
      <CustomerTelegramLinkDialog
        open={!!linkCustomer}
        onOpenChange={(v) => !v && setLinkCustomer(null)}
        customer={linkCustomer}
        onLinkUpdated={() => qc.invalidateQueries()}
      />

      <CustomerReturnDialog
        customer={returnCustomer}
        open={!!returnCustomer}
        onOpenChange={(v) => !v && setReturnCustomer(null)}
        onCompleted={() => qc.invalidateQueries()}
      />

      {/* Dublikat mijozni asosiy kartaga birlashtirish (SuperAdmin) */}
      <Dialog open={!!mergeSource} onOpenChange={(v) => !v && setMergeSource(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitMerge className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Mijoz kartalarini birlashtirish
            </DialogTitle>
            <DialogDescription>
              <b>{mergeSource?.name}</b> ({fmtMoney(mergeSource?.balance ?? 0)}) dagi barcha xarid, to&apos;lov va
              qarzlar tanlangan asosiy mijozga o&apos;tkaziladi, bu dublikat karta esa arxivlanadi.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label>Qaysi asosiy mijozga qo&apos;shilsin?</Label>
              <Select value={mergeTargetId} onValueChange={setMergeTargetId}>
                <SelectTrigger>
                  <SelectValue placeholder="Asosiy mijozni tanlang..." />
                </SelectTrigger>
                <SelectContent>
                  {(customers ?? [])
                    .filter((c) => c.id !== mergeSource?.id)
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name} ({fmtMoney(c.balance)})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeSource(null)}>
              Bekor
            </Button>
            <Button
              disabled={!mergeTargetId || merging}
              onClick={async () => {
                if (!mergeSource || !mergeTargetId) return;
                setMerging(true);
                try {
                  const res = await mergeLocalCustomers(mergeSource.id, mergeTargetId);
                  await qc.invalidateQueries();
                  toast.success(
                    `Birlashtirildi (${res.mergedSales} sotuv, ${res.mergedPayments} to'lov). Yangi balans: ${fmtMoney(res.targetBalance)}`
                  );
                  setMergeSource(null);
                  setQuickId(mergeTargetId);
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setMerging(false);
                }
              }}
            >
              {merging ? "Birlashtirilmoqda..." : "Birlashtirish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BossPinPromptDialog
        open={!!pinAction}
        onOpenChange={(v) => !v && setPinAction(null)}
        title={pinAction?.label}
        onVerified={() => {
          pinAction?.run();
          setPinAction(null);
        }}
      />
    </>
  );
}
