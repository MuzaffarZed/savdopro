import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  CalendarClock,
  CheckCircle2,
  Copy,
  FileText,
  Globe,
  MapPin,
  MessageSquare,
  Mic,
  Navigation,
  Package,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Volume2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { fmtMoney, getProductUnit, newIdempotencyKey } from "@/lib/format";
import {
  createLocalExpense,
  createLocalReturn,
  getLocalActiveShift,
  listCustomerCustomPrices,
  listLocalCustomers,
  listLocalExpenses,
  listLocalPayments,
  listLocalProducts,
  listLocalReturns,
  listLocalSales,
  listLocalTelegramOrders,
  listLocalWarehouses,
  processLocalDebtPayment,
  processLocalPurchase,
  updateLocalCustomer,
  updateLocalProduct,
  type LocalCustomer,
  type LocalProduct,
} from "@/lib/local-db";
import {
  getNativeTtsDiagnostics,
  openNativeTtsSettings,
  sendDeviceSms,
  speakTextAloud,
  startUnifiedVoiceInput,
} from "@/lib/native-bridge";
import { enqueueAndSendTelegramMessage, getCustomerTelegramLink, loadTelegramSettings, parseBossChatIds, sendTelegramDirectMessage } from "@/lib/telegram-service";
import {
  analyzeLocalBusinessOffline,
  answerOfflineAiQuestion,
  buildAutoProductKeywords,
  deleteAiProductAlias,
  loadAiProductAliases,
  mergeAiProductAliases,
  parseUzbekTradeCommand,
  saveAiProductAlias,
  type OfflineAiConversationContext,
  type ParsedTradeCommand,
} from "@/lib/offline-ai";
import {
  classifyUzbekWithMiniAi,
  dismissAiHardPhrase,
  forgetMiniAiIntent,
  getMiniAiStats,
  loadAiHardPhrases,
  loadAiSelfTrainLog,
  loadMiniAiMemory,
  mergeMiniAiLearned,
  MINI_AI_INTENT_LABELS,
  parseAiBrainShareBundle,
  recordAiHardPhrase,
  retrainMiniAiFromShopData,
  syncCuratedAiFromInternet,
  teachMiniAiIntent,
  type MiniAiIntent,
} from "@/lib/offline-agent-engine";
import { cn } from "@/lib/utils";

export interface OfflineAiSaleApplyPayload {
  customer: LocalCustomer | null;
  items: Array<{ product: LocalProduct; quantity: number; unitPrice: number; unit?: string | null }>;
  paymentMode: "cash" | "click" | "debt" | "partial";
  paidAmount: number | null;
  discountAmount?: number;
}

interface OfflineAiDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Optional handler when opened inside POS: fills cart + customer directly */
  onApplySaleCommand?: (payload: OfflineAiSaleApplyPayload) => void;
  defaultTab?: "command" | "forecast" | "risk" | "qa";
}

export function OfflineAiDialog({
  open,
  onOpenChange,
  onApplySaleCommand,
  defaultTab = "command",
}: OfflineAiDialogProps) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"command" | "forecast" | "risk" | "qa">(defaultTab);
  const [riskFilter, setRiskFilter] = useState<"all" | "high" | "overdue">("all");
  const [cmdInput, setCmdInput] = useState("");
  const [multiLineOpen, setMultiLineOpen] = useState(false);
  const [aliasPanelOpen, setAliasPanelOpen] = useState(false);
  const [aliasWord, setAliasWord] = useState("");
  const [aliasProdId, setAliasProdId] = useState("");
  const [aliases, setAliases] = useState(() => loadAiProductAliases());
  const [miniAiMemory, setMiniAiMemory] = useState(() => loadMiniAiMemory());
  const [teachPhrase, setTeachPhrase] = useState("");
  const [teachIntent, setTeachIntent] = useState<MiniAiIntent>("sale");
  const [shareOpen, setShareOpen] = useState(false);
  const [shareJson, setShareJson] = useState("");
  const [trainLog, setTrainLog] = useState(() => loadAiSelfTrainLog());
  const [hardPhrases, setHardPhrases] = useState(() => loadAiHardPhrases());
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [trainTick, setTrainTick] = useState(0);
  const [replacingProdKey, setReplacingProdKey] = useState<string | null>(null);
  const qaContextRef = useRef<OfflineAiConversationContext>({});
  const [listening, setListening] = useState(false);
  const [applying, setApplying] = useState(false);
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaMessages, setQaMessages] = useState<Array<{ role: "user" | "ai"; text: string }>>([]);
  const [qaListening, setQaListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      return localStorage.getItem("savdopro_ai_autospeak") === "1";
    } catch {
      return false;
    }
  });
  const recRef = useRef<{ stop: () => void } | null>(null);

  const { data: products = [] } = useQuery({
    queryKey: ["products"],
    queryFn: listLocalProducts,
    enabled: open,
  });
  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: listLocalCustomers,
    enabled: open,
  });
  const { data: sales = [] } = useQuery({
    queryKey: ["offline-ai-sales"],
    queryFn: () => listLocalSales({ includeRolledBack: true }),
    enabled: open,
  });
  const { data: telegramOrders = [] } = useQuery({
    queryKey: ["offline-ai-tg-orders"],
    queryFn: () => listLocalTelegramOrders(),
    enabled: open,
  });
  const { data: payments = [] } = useQuery({
    queryKey: ["offline-ai-payments"],
    queryFn: () => listLocalPayments(),
    enabled: open,
  });
  const { data: expenses = [] } = useQuery({
    queryKey: ["offline-ai-expenses"],
    queryFn: () => listLocalExpenses(),
    enabled: open,
  });
  const { data: returns = [] } = useQuery({
    queryKey: ["offline-ai-returns"],
    queryFn: () => listLocalReturns(),
    enabled: open,
  });
  const { data: customPrices = [] } = useQuery({
    queryKey: ["offline-ai-custom-prices"],
    queryFn: () => listCustomerCustomPrices(),
    enabled: open,
  });

  const customerPriceMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const row of customPrices) {
      if (row.unit) {
        m.set(`${row.customer_id}::${row.product_id}::${row.unit}`, row.sell_price);
      } else {
        m.set(`${row.customer_id}::${row.product_id}`, row.sell_price);
      }
    }
    return m;
  }, [customPrices]);

  const parsed: ParsedTradeCommand | null = useMemo(() => {
    if (!cmdInput.trim()) return null;
    return parseUzbekTradeCommand(cmdInput, customers, products, undefined, {
      customerPriceMap,
      recentSales: sales,
    });
  }, [cmdInput, customers, products, customerPriceMap, sales]);

  const insights = useMemo(
    () =>
      analyzeLocalBusinessOffline({
        products,
        customers,
        sales,
        payments,
        expenses,
        returns,
        telegramOrders,
      }),
    [products, customers, sales, payments, expenses, returns, telegramOrders]
  );

  const startVoice = async () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    setListening(true);
    try {
      const text = await startUnifiedVoiceInput("uz-UZ");
      if (text) {
        setCmdInput(text);
        toast.success(`Ovoz aniqlandi: "${text}"`);
      }
    } catch (e) {
      toast.info(e instanceof Error ? e.message : "Ovoz eshitilmadi — matn yozing");
    } finally {
      setListening(false);
    }
  };

  const reinforceFromConfirmedCommand = (cmd: ParsedTradeCommand) => {
    if (!cmd.rawText || cmd.rawText.trim().length < 4 || cmd.kind === "unknown") return;
    if (cmd.aiPrediction && cmd.aiPrediction.confidence >= 88) return;
    const mappedIntent: MiniAiIntent =
      cmd.kind === "expense"
        ? cmd.scope === "company"
          ? "expense_company"
          : "expense_personal"
        : cmd.kind;
    setMiniAiMemory(teachMiniAiIntent(cmd.rawText.trim(), mappedIntent));
  };

  const handleConfirmCommand = async () => {
    if (!parsed || parsed.kind === "unknown") return;
    setApplying(true);
    try {
      if (parsed.kind === "sale") {
        if (!parsed.items.length) {
          toast.error("Buyruqda mahsulot topilmadi");
          return;
        }
        if (onApplySaleCommand) {
          onApplySaleCommand({
            customer: parsed.customer,
            items: parsed.items,
            paymentMode: parsed.paymentMode,
            paidAmount: parsed.paidAmount,
            discountAmount: parsed.discountAmount,
          });
          reinforceFromConfirmedCommand(parsed);
          setCmdInput("");
          onOpenChange(false);
          toast.success("AI buyrug'i savatga joylandi — tekshirib yakunlang");
        } else {
          toast.info("Sotuv savatini to'ldirish uchun POS — Sotuv sahifasidan Oflayn AI ni oching");
        }
      } else if (parsed.kind === "expense") {
        if (parsed.amount <= 0) {
          toast.error("Rasxod summasi aniqlanmadi");
          return;
        }
        await createLocalExpense({
          scope: parsed.scope,
          category: parsed.category,
          amount: parsed.amount,
          note: parsed.note,
        });
        reinforceFromConfirmedCommand(parsed);
        await qc.invalidateQueries();
        toast.success(
          `${parsed.scope === "company" ? "Ishxona" : "O'zim uchun"} rasxodi saqlandi: -${fmtMoney(parsed.amount)}`
        );
        setCmdInput("");
      } else if (parsed.kind === "payment") {
        if (!parsed.customer) {
          toast.error("To'lov qaysi mijozdan ekani aniqlanmadi");
          return;
        }
        if (parsed.amount <= 0) {
          toast.error("To'lov summasi aniqlanmadi");
          return;
        }
        await processLocalDebtPayment({
          customer_id: parsed.customer.id,
          amount: parsed.amount,
          method: parsed.method,
          note: parsed.note,
          user_id: "local-owner",
          idempotency_key: newIdempotencyKey(),
        });
        await qc.invalidateQueries();
        toast.success(`${parsed.customer.name} dan ${fmtMoney(parsed.amount)} qarz to'lovi qabul qilindi`);
        setCmdInput("");
      } else if (parsed.kind === "promise") {
        if (!parsed.customer) {
          toast.error("Mijoz aniqlanmadi");
          return;
        }
        await updateLocalCustomer(parsed.customer.id, { debt_promise_date: parsed.promiseDateIso });
        await qc.invalidateQueries();
        toast.success(`${parsed.customer.name} uchun va'da sanasi belgilandi: ${parsed.promiseDateIso}`);
        setCmdInput("");
      } else if (parsed.kind === "price_update") {
        if (!parsed.product || parsed.newPrice <= 0) {
          toast.error("Mahsulot yoki yangi narx aniqlanmadi");
          return;
        }
        await updateLocalProduct(
          parsed.product.id,
          parsed.isKgPrice ? { kg_sell_price: parsed.newPrice } : { sell_price: parsed.newPrice }
        );
        await qc.invalidateQueries();
        toast.success(
          `${parsed.product.name} ${parsed.isKgPrice ? "kilogramm " : ""}narxi ${fmtMoney(parsed.newPrice)} ga yangilandi`
        );
        setCmdInput("");
      } else if (parsed.kind === "stock_in") {
        if (parsed.items.length === 0) {
          toast.error("Kirim qilinadigan tovar topilmadi");
          return;
        }
        const [activeShift, whs] = await Promise.all([getLocalActiveShift(), listLocalWarehouses()]);
        const targetWhId = activeShift?.warehouse_id || whs[0]?.id || "";
        for (const it of parsed.items) {
          const baseUnit = getProductUnit(it.product.name, it.product.category, it.product.unit);
          const kgFactor = Number(it.product.kg_factor || 0);
          const baseQty =
            it.unit === "kg" && baseUnit !== "kg" && kgFactor > 0
              ? Math.round((it.quantity / kgFactor) * 1000) / 1000
              : it.quantity;
          if (targetWhId) {
            await processLocalPurchase({
              product_id: it.product.id,
              warehouse_id: targetWhId,
              quantity: baseQty,
              cost_price: Number(it.product.cost_price || 0),
              note: `AI Kirim: ${parsed.rawText}`,
            });
          } else {
            await updateLocalProduct(it.product.id, {
              stock_qty: Number(it.product.stock_qty || 0) + baseQty,
            });
          }
        }
        await qc.invalidateQueries();
        toast.success(`${parsed.items.length} xil mahsulot omborga kirim qilindi!`);
        setCmdInput("");
      } else if (parsed.kind === "return") {
        if (!parsed.customer || parsed.items.length === 0) {
          toast.error("Vozvrat uchun mijoz va tovar kerak");
          return;
        }
        await createLocalReturn({
          customer_id: parsed.customer.id,
          refund_method: parsed.refundMethod,
          items: parsed.items.map((it) => ({
            product_id: it.product.id,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            unit: it.unit,
          })),
          note: `AI Vozvrat: ${parsed.rawText}`,
        });
        await qc.invalidateQueries();
        toast.success(`${parsed.customer.name} dan vozvrat rasmiylashtirildi (${fmtMoney(parsed.totalEstimated)})`);
        setCmdInput("");
      } else if (parsed.kind === "remind") {
        if (!parsed.customer) {
          toast.error("Mijoz aniqlanmadi");
          return;
        }
        const link = await getCustomerTelegramLink(parsed.customer.id);
        const settings = loadTelegramSettings();
        if (parsed.channel !== "sms" && settings.botToken && link?.telegramChatId && link.linkStatus === "linked") {
          const res = await enqueueAndSendTelegramMessage({
            customerId: parsed.customer.id,
            customerName: parsed.customer.name,
            eventType: "reminder",
            telegramChatId: link.telegramChatId,
            formattedText: parsed.messageText,
            idempotencyKey: `ai-rem-${parsed.customer.id}-${Date.now()}`,
          });
          if (res.sent) toast.success(`${parsed.customer.name} Telegramiga xabar yuborildi!`);
          else toast.info("Telegram navbatiga qo'yildi");
          setCmdInput("");
        } else if (parsed.customer.phone && parsed.channel !== "telegram") {
          const res = sendDeviceSms(parsed.customer.phone, parsed.messageText, false);
          if (res.ok) toast.success("SMS xabar oynasi ochildi");
          else toast.error(res.error || "SMS ochilmadi");
          setCmdInput("");
        } else {
          void navigator.clipboard.writeText(parsed.messageText);
          toast.info("Telegram/telefon ulanmagan — xabar matni nusxalandi");
        }
      }
    } catch (e) {
      toast.error((e as Error).message || "Buyruqni bajarishda xato");
    } finally {
      setApplying(false);
    }
  };

  const askQuestion = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const ans = answerOfflineAiQuestion(clean, insights, customers, {
      products,
      sales,
      payments,
      context: qaContextRef.current,
      onUpdateContext: (next) => {
        qaContextRef.current = next;
      },
    });
    setQaMessages((prev) => [...prev, { role: "user", text: clean }, { role: "ai", text: ans }]);
    setQaQuestion("");
    if (autoSpeak) {
      speakTextAloud(ans);
    }
  };

  const askByVoice = async () => {
    setQaListening(true);
    try {
      const spoken = await startUnifiedVoiceInput("uz-UZ");
      if (spoken) {
        askQuestion(spoken);
      }
    } catch (e) {
      toast.info(e instanceof Error ? e.message : "Ovoz eshitilmadi — matn yozing");
    } finally {
      setQaListening(false);
    }
  };

  const sampleCustomer = useMemo(() => {
    const active = customers.filter((c) => !c.deleted_at && c.name.trim().length >= 3);
    const clean = active
      .filter((c) => /^[a-zA-Zʻ‘’а-яА-Я]/.test(c.name.trim()) && c.name.trim().length <= 16)
      .sort((a, b) => a.name.length - b.name.length);
    return clean[0] ?? active[0] ?? null;
  }, [customers]);

  const sampleProduct = useMemo(() => {
    const active = products.filter((p) => !p.deleted_at);
    return active.find((p) => /\b1\s*k|\b1\s*kg/i.test(p.name)) ?? active[0] ?? null;
  }, [products]);

  const ttsDiag = useMemo(() => getNativeTtsDiagnostics(), [open, qaMessages.length]);
  const miniAiStats = useMemo(() => getMiniAiStats(), [open, miniAiMemory.length, trainTick]);

  // Kuniga 1 marta real lokal bazadan (mahsulot, mijoz, rasxod, to'lov, vozvrat) avtomatik qayta o'qitish
  useEffect(() => {
    if (!open) return;
    if (products.length === 0 && customers.length === 0 && expenses.length === 0) return;
    const curLog = loadAiSelfTrainLog();
    if (curLog.lastLocalDateIso === insights.todayIso && curLog.autoSamplesCount > 0) return;
    retrainMiniAiFromShopData({
      products,
      customers,
      expenses,
      sales,
      payments,
      returns,
      todayIso: insights.todayIso,
    });
    setTrainLog(loadAiSelfTrainLog());
    setTrainTick((t) => t + 1);
  }, [open, products, customers, expenses, sales, payments, returns, insights.todayIso]);

  // AI tushunmagan yoki ishonchi past bo'lgan iboralarni sokin yozib borish (1.2s kutib)
  useEffect(() => {
    if (!open || !parsed || !cmdInput.trim() || cmdInput.trim().length < 5) return;
    const isHard =
      parsed.kind === "unknown" ||
      (parsed.kind === "sale" && parsed.items.length === 0 && Boolean(parsed.customer)) ||
      Boolean(parsed.aiPrediction && parsed.aiPrediction.confidence < 50);
    if (!isHard) return;
    const timer = setTimeout(() => {
      const next = recordAiHardPhrase(
        cmdInput.trim(),
        parsed.aiPrediction?.intent ?? "sale",
        parsed.aiPrediction?.confidence ?? 0
      );
      setHardPhrases(next);
    }, 1200);
    return () => clearTimeout(timer);
  }, [open, parsed, cmdInput]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[calc(100dvh-1.5rem)] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-3 border-b bg-card/60">
          <DialogTitle className="flex items-center justify-between gap-2 text-base pr-6">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary shrink-0">
                <Bot className="h-4 w-4" />
              </span>
              <span className="truncate">Oflayn Savdo AI Yordamchi</span>
              <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-600 dark:text-emerald-400 shrink-0 hidden sm:inline-flex">
                100% Oflayn · 0 MB
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !autoSpeak;
                setAutoSpeak(next);
                try {
                  localStorage.setItem("savdopro_ai_autospeak", next ? "1" : "0");
                } catch {}
                toast.success(next ? "Avto-ovozli javob yoqildi" : "Avto-ovozli javob o'chirildi");
              }}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors shrink-0",
                autoSpeak
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-muted/40 text-muted-foreground hover:bg-muted"
              )}
              title="AI javoblarini avtomatik sof o'zbekcha ovozda o'qib berish"
            >
              <Volume2 className="h-3 w-3" /> Avto-ovoz
            </button>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Internetsiz o&apos;zbekcha buyruqlarni savat/rasxodga aylantiradi, ertangi yuk va qarzlarni hisoblaydi.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as typeof tab)}
          className="flex-1 flex flex-col min-h-0"
        >
          <div className="px-4 pt-2.5 border-b bg-muted/20">
            <TabsList className="grid grid-cols-4 w-full">
              <TabsTrigger value="command" className="text-[11px] sm:text-xs gap-1">
                <Sparkles className="h-3.5 w-3.5" /> Buyruq
              </TabsTrigger>
              <TabsTrigger value="forecast" className="text-[11px] sm:text-xs gap-1">
                <Truck className="h-3.5 w-3.5" /> Co-Pilot ({insights.morningLoadPlan.length})
              </TabsTrigger>
              <TabsTrigger value="risk" className="text-[11px] sm:text-xs gap-1">
                <ShieldAlert className="h-3.5 w-3.5" /> Xavf ({insights.creditRisks.length})
              </TabsTrigger>
              <TabsTrigger value="qa" className="text-[11px] sm:text-xs gap-1">
                <Bot className="h-3.5 w-3.5" /> Savol
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <TabsContent value="command" className="mt-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                <span>
                  Telefondan o&apos;qildi:{" "}
                  <b className="text-foreground">{products.filter((p) => !p.deleted_at).length} ta mahsulot</b> ·{" "}
                  <b className="text-foreground">{customers.filter((c) => !c.deleted_at).length} ta mijoz</b>
                </span>
                <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                  {miniAiStats.totalVocabularyTerms}+ so&apos;z lug&apos;at · 5 agent · {miniAiStats.learnedSamples} o&apos;rganilgan
                </span>
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    placeholder='Masalan: "Abdulajonga 5 ta 1k paket qarzga" yoki "Benzin 50 ming rasxod"'
                    className="pr-10 h-10 text-sm"
                  />
                  <button
                    type="button"
                    onClick={startVoice}
                    className={cn(
                      "absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md transition-colors",
                      listening ? "text-rose-500 animate-pulse bg-rose-500/10" : "text-muted-foreground hover:text-primary"
                    )}
                    title="Ovoz bilan aytish"
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 items-center justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "Benzin 50 ming ishxona rasxod",
                    "Abet 15 ming o'zim uchun",
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setCmdInput(sample)}
                      className="text-[11px] rounded-full border bg-muted/40 hover:bg-muted px-2.5 py-1 text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                  {sampleCustomer && sampleProduct && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCmdInput(`${sampleCustomer.name}ga ikkita ${sampleProduct.name} va yarim kg ${sampleProduct.name} qarzga`)}
                        className="text-[11px] rounded-full border bg-muted/40 hover:bg-muted px-2.5 py-1 text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {sampleCustomer.name}ga ikkita {sampleProduct.name} va yarim kg qarzga
                      </button>
                      <button
                        type="button"
                        onClick={() => setCmdInput(`${sampleCustomer.name}ga oxirgidek`)}
                        className="text-[11px] rounded-full border bg-muted/40 hover:bg-muted px-2.5 py-1 text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {sampleCustomer.name}ga oxirgidek
                      </button>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMultiLineOpen((v) => !v)}
                    className={cn(
                      "text-[11px] rounded-full border px-2.5 py-1 inline-flex items-center gap-1 transition-colors",
                      multiLineOpen ? "border-primary bg-primary/15 text-primary" : "bg-muted/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <FileText className="h-3 w-3" /> Ro&apos;yxat qo&apos;yish
                  </button>
                  <button
                    type="button"
                    onClick={() => setAliasPanelOpen((v) => !v)}
                    className={cn(
                      "text-[11px] rounded-full border px-2.5 py-1 inline-flex items-center gap-1 transition-colors",
                      aliasPanelOpen ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-500" : "bg-muted/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <BookOpen className="h-3 w-3" /> Lug&apos;at ({aliases.length})
                  </button>
                </div>
              </div>

              {multiLineOpen && (
                <textarea
                  rows={4}
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  placeholder={"Telegram/WhatsApp dan nusxalab tashlang:\nShukurali aka:\n1k paket - 5 pachka\n1k paket 2.5 kg\nqarzga"}
                  className="w-full rounded-lg border bg-background px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              )}

              {aliasPanelOpen && (
                <div className="rounded-xl border bg-muted/20 p-3 space-y-2 text-xs">
                  <div className="font-semibold flex items-center justify-between">
                    <span>AI ga qisqa nom (sleng) o&apos;rgatish</span>
                    <span className="text-[10px] text-muted-foreground">Masalan: &quot;oq&quot; → 1k paket</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-1.5">
                    <Input
                      value={aliasWord}
                      onChange={(e) => setAliasWord(e.target.value)}
                      placeholder="Masalan: oq"
                      className="h-8 text-xs sm:w-44"
                    />
                    <select
                      value={aliasProdId}
                      onChange={(e) => setAliasProdId(e.target.value)}
                      className="h-8 flex-1 rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="">Mahsulotni tanlang...</option>
                      {products.filter((p) => !p.deleted_at).map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 text-xs gap-1 shrink-0"
                      onClick={() => {
                        const prod = products.find((p) => p.id === aliasProdId);
                        if (!aliasWord.trim() || !prod) {
                          toast.error("So'z va mahsulotni tanlang");
                          return;
                        }
                        const next = saveAiProductAlias(aliasWord.trim(), prod);
                        setAliases(next);
                        setAliasWord("");
                        toast.success(`O'rgatildi: "${aliasWord.trim()}" = ${prod.name}`);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Qo&apos;shish
                    </Button>
                  </div>
                  {aliases.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {aliases.map((a) => (
                        <span key={a.alias} className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-[11px]">
                          <b>{a.alias}</b> → {a.productName}
                          <button
                            type="button"
                            onClick={() => setAliases(deleteAiProductAlias(a.alias))}
                            className="text-muted-foreground hover:text-destructive ml-0.5"
                            title="O'chirish"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="border-t pt-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-primary">
                        Kichik AI &amp; 5-Agent Xotirasi
                      </span>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {miniAiStats.totalVocabularyTerms}+ so&apos;z · {miniAiStats.baseSamples} namuna · {miniAiStats.featureCount} belgi
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-1.5">
                      <Input
                        value={teachPhrase}
                        onChange={(e) => setTeachPhrase(e.target.value)}
                        placeholder="Masalan: zapravka 70 ming"
                        className="h-8 text-xs flex-1"
                      />
                      <select
                        value={teachIntent}
                        onChange={(e) => setTeachIntent(e.target.value as MiniAiIntent)}
                        className="h-8 rounded-md border bg-background px-2 text-xs sm:w-40"
                      >
                        {(Object.keys(MINI_AI_INTENT_LABELS) as MiniAiIntent[]).map((k) => (
                          <option key={k} value={k}>
                            {MINI_AI_INTENT_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-8 text-xs gap-1 shrink-0"
                        onClick={() => {
                          if (teachPhrase.trim().length < 2) {
                            toast.error("Kamida 2 harfli ibora yozing");
                            return;
                          }
                          const next = teachMiniAiIntent(teachPhrase.trim(), teachIntent);
                          setMiniAiMemory(next);
                          setTeachPhrase("");
                          toast.success(`Kichik AI o'rgandi: "${MINI_AI_INTENT_LABELS[teachIntent]}"`);
                        }}
                      >
                        <Bot className="h-3.5 w-3.5" /> O&apos;rgatish
                      </Button>
                    </div>
                    {teachPhrase.trim().length >= 2 && (() => {
                      const livePred = classifyUzbekWithMiniAi(teachPhrase);
                      if (!livePred.top3.length) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="text-muted-foreground">Jonli taxmin:</span>
                          {livePred.top3.map((p) => (
                            <span
                              key={p.intent}
                              className="rounded border bg-background px-1.5 py-0.5 font-mono"
                            >
                              {p.label}: <b>{p.confidence}%</b>
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                        onClick={() => {
                          const res = retrainMiniAiFromShopData({
                            products,
                            customers,
                            expenses,
                            sales,
                            payments,
                            returns,
                            todayIso: insights.todayIso,
                          });
                          setTrainLog(loadAiSelfTrainLog());
                          setTrainTick((t) => t + 1);
                          toast.success(res.summary);
                        }}
                      >
                        <RotateCcw className="h-3 w-3" /> Real bazadan qayta o&apos;qitish
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={syncingCloud}
                        className="h-7 text-[10px] gap-1 border-primary/40 text-primary"
                        onClick={async () => {
                          setSyncingCloud(true);
                          try {
                            const res = await syncCuratedAiFromInternet();
                            setTrainLog(loadAiSelfTrainLog());
                            setTrainTick((t) => t + 1);
                            if (res.ok) toast.success(res.message);
                            else toast.info(res.message);
                          } finally {
                            setSyncingCloud(false);
                          }
                        }}
                      >
                        <Globe className="h-3 w-3" /> {syncingCloud ? "Yuklanmoqda..." : "Internetdan yangilash"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] gap-1"
                        onClick={() => {
                          const bundle = JSON.stringify({
                            version: 1,
                            exportedAt: new Date().toISOString(),
                            aliases,
                            learnedExamples: miniAiMemory,
                          });
                          void navigator.clipboard.writeText(bundle);
                          toast.success(`AI xotira nusxalandi (${aliases.length} sinonim, ${miniAiMemory.length} ibora) — sherik telefoniga tashlang!`);
                        }}
                      >
                        <Copy className="h-3 w-3" /> Boshqa telefonga nusxa
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] gap-1"
                        onClick={() => setShareOpen((v) => !v)}
                      >
                        <FileText className="h-3 w-3" /> Xotira yuklash
                      </Button>
                    </div>
                    <div className="rounded-lg border bg-background/70 px-2 py-1.5 text-[10px] text-muted-foreground flex flex-wrap items-center justify-between gap-1 font-mono">
                      <span>
                        Asosiy: <b className="text-foreground">{miniAiStats.baseSamples}</b> · Bazadan:{" "}
                        <b className="text-emerald-600 dark:text-emerald-400">{miniAiStats.autoSamples}</b> · Internet:{" "}
                        <b className="text-primary">{miniAiStats.cloudSamples}</b> · O&apos;rgatilgan:{" "}
                        <b className="text-foreground">{miniAiStats.learnedSamples}</b>
                      </span>
                      <span className="font-sans truncate max-w-[260px]" title={trainLog.summary}>
                        {trainLog.cloudVersion ? `v${trainLog.cloudVersion}` : trainLog.lastLocalDateIso || ""}
                      </span>
                    </div>
                    {hardPhrases.length > 0 && (
                      <div className="rounded-lg border border-amber-500/35 bg-amber-500/5 p-2 space-y-1.5">
                        <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          AI qiynalgan iboralar ({hardPhrases.length} ta) — 1 bosishda o&apos;rgating:
                        </div>
                        <div className="space-y-1 max-h-24 overflow-y-auto">
                          {hardPhrases.slice(0, 5).map((hp) => (
                            <div key={hp.text} className="flex items-center justify-between gap-1.5 text-[10px]">
                              <span className="truncate flex-1 font-mono">&quot;{hp.text}&quot;</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setMiniAiMemory(teachMiniAiIntent(hp.text, hp.guessedIntent));
                                  setHardPhrases(dismissAiHardPhrase(hp.text));
                                  toast.success(`"${hp.text}" → ${MINI_AI_INTENT_LABELS[hp.guessedIntent]} deb o'rgatildi!`);
                                }}
                                className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 font-sans font-medium text-primary shrink-0"
                              >
                                {MINI_AI_INTENT_LABELS[hp.guessedIntent]} ✓
                              </button>
                              <button
                                type="button"
                                onClick={() => setHardPhrases(dismissAiHardPhrase(hp.text))}
                                className="text-muted-foreground hover:text-destructive shrink-0"
                                title="O'chirish"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {shareOpen && (
                      <div className="space-y-1.5 rounded-lg border bg-background p-2">
                        <textarea
                          rows={3}
                          value={shareJson}
                          onChange={(e) => setShareJson(e.target.value)}
                          placeholder="Boshqa telefondan olingan AI JSON kodini shu yerga qo'ying..."
                          className="w-full rounded border bg-muted/20 px-2 py-1.5 text-[10px] font-mono"
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() => {
                            const bundle = parseAiBrainShareBundle(shareJson);
                            if (!bundle) {
                              toast.error("Yaroqli AI xotira JSON kodi topilmadi");
                              return;
                            }
                            const alRes = mergeAiProductAliases(bundle.aliases, products);
                            const mlRes = mergeMiniAiLearned(bundle.learnedExamples);
                            setAliases(alRes.aliases);
                            setMiniAiMemory(mlRes.items);
                            setShareJson("");
                            setShareOpen(false);
                            toast.success(`Yuklandi: +${alRes.added} sinonim, +${mlRes.added} ibora!`);
                          }}
                        >
                          Birlashtirish va saqlash
                        </Button>
                      </div>
                    )}
                    {miniAiMemory.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {miniAiMemory.slice(0, 12).map((ex) => (
                          <span key={ex.text} className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-[10px]">
                            <span className="truncate max-w-[140px]">{ex.text}</span>
                            <b className="text-primary">{MINI_AI_INTENT_LABELS[ex.intent]}</b>
                            <button
                              type="button"
                              onClick={() => setMiniAiMemory(forgetMiniAiIntent(ex.text))}
                              className="text-muted-foreground hover:text-destructive"
                              title="O'chirish"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="border-t pt-2 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Telefondagi katalogdan avtomatik o&apos;qilgan mahsulotlar ({products.filter((p) => !p.deleted_at).length} ta)
                    </div>
                    <div className="max-h-28 overflow-y-auto flex flex-wrap gap-1">
                      {products.filter((p) => !p.deleted_at).slice(0, 40).map((p) => (
                        <span
                          key={p.id}
                          className="rounded border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          title={`Avtomatik tushuniladi: ${buildAutoProductKeywords(p.name).join(", ")}`}
                        >
                          <b className="text-foreground">{p.name}</b>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {parsed && parsed.agentTrace && parsed.agentTrace.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  {parsed.agentTrace.map((st, idx) => (
                    <span
                      key={st.id}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5",
                        st.status === "ok"
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      )}
                      title={st.detail}
                    >
                      <span className="font-semibold">{st.name}:</span>
                      <span>{st.detail}</span>
                      {idx < parsed.agentTrace!.length - 1 && <span className="sr-only">→</span>}
                    </span>
                  ))}
                </div>
              )}

              {parsed && parsed.kind === "unknown" && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                  <div>{parsed.hint}</div>
                  {parsed.aiPrediction && parsed.aiPrediction.confidence >= 25 && (
                    <div className="text-[11px] flex flex-wrap items-center gap-1.5">
                      <span>
                        Kichik AI taxmini: <b>{parsed.aiPrediction.label} ({parsed.aiPrediction.confidence}%)</b>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = teachMiniAiIntent(cmdInput.trim(), parsed.aiPrediction!.intent);
                          setMiniAiMemory(next);
                          toast.success(`"${cmdInput.trim()}" → ${parsed.aiPrediction!.label} deb eslab qolindi`);
                        }}
                        className="rounded-full border border-amber-600/40 bg-background/70 px-2 py-0.5 text-[10px] font-semibold hover:bg-background"
                      >
                        To&apos;g&apos;ri, eslab qol
                      </button>
                    </div>
                  )}
                </div>
              )}

              {parsed && parsed.kind === "sale" && (
                <div className="rounded-xl border border-primary/40 bg-primary/5 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-primary flex items-center gap-1.5">
                      <ShoppingCart className="h-3.5 w-3.5" /> SOTUV BUYRUQ ANIQLANDI
                    </span>
                    <Badge variant="outline" className="text-[10px] uppercase">
                      {parsed.paymentMode === "debt"
                        ? "Qarzga (Nasiya)"
                        : parsed.paymentMode === "click"
                          ? "Click"
                          : parsed.paymentMode === "partial"
                            ? "Qisman"
                            : "Naqd"}
                    </Badge>
                  </div>
                  <div>
                    Mijoz:{" "}
                    <b className="text-foreground">
                      {parsed.customer ? parsed.customer.name : "Tanlanmadi (kassada tanlaysiz)"}
                    </b>
                    {parsed.repeatSourceLabel && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">
                        {parsed.repeatSourceLabel}
                      </Badge>
                    )}
                  </div>
                  <div className="space-y-1 rounded-lg border bg-card/70 p-2">
                    {parsed.items.length === 0 ? (
                      <div className="space-y-2 py-1">
                        <div className="text-muted-foreground">
                          Mahsulot aniq topilmadi
                          {parsed.detectedQuantities && parsed.detectedQuantities.length > 0 && (
                            <span className="ml-1 font-mono text-foreground">
                              (miqdor: {parsed.detectedQuantities.map((q) => `${q.quantity}${q.unit ? ` ${q.unit}` : ""}`).join(" + ")})
                            </span>
                          )}
                        </div>
                        {parsed.suggestedProducts && parsed.suggestedProducts.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-primary">
                              Shularni nazarda tutdingizmi? (bosing — AI eslab qoladi):
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {parsed.suggestedProducts.map(({ product }) => (
                                <button
                                  key={product.id}
                                  type="button"
                                  onClick={() => {
                                    const qtys =
                                      parsed.detectedQuantities && parsed.detectedQuantities.length > 0
                                        ? parsed.detectedQuantities
                                            .map((q) => `${q.quantity} ${q.unit || "ta"}`)
                                            .join(" va ")
                                        : "1 ta";
                                    const custName = parsed.customer ? `${parsed.customer.name}ga ` : "";
                                    const payWord =
                                      parsed.paymentMode === "debt"
                                        ? " qarzga"
                                        : parsed.paymentMode === "click"
                                          ? " click"
                                          : "";
                                    // Teach short non-numeric words if user said an unrecognized nickname
                                    const learnedPhrase = cmdInput
                                      .toLowerCase()
                                      .replace(parsed.customer?.name.toLowerCase() ?? "", " ")
                                      .replace(/\b(\d+(?:[.,]\d+)?|bitta|bir|ikkita|ikki|uchta|uch|tortta|tort|beshta|besh|yarim|ta|dona|pachka|kg|kilo|qarzga|naqd|click|ming)\b/gi, " ")
                                      .trim();
                                    if (learnedPhrase.length >= 3 && learnedPhrase.length <= 28) {
                                      setAliases(saveAiProductAlias(learnedPhrase, product));
                                    }
                                    setCmdInput(`${custName}${product.name} ${qtys}${payWord}`);
                                    toast.success(`"${product.name}" tanlandi va AI lug'atiga eslab qolindi!`);
                                  }}
                                  className="rounded-lg border border-primary/40 bg-primary/10 hover:bg-primary/20 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors"
                                >
                                  {product.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      parsed.items.map((it) => {
                        const unitLabel = it.unit || getProductUnit(it.product.name, it.product.category, it.product.unit);
                        const itemKey = `${it.product.id}::${unitLabel}`;
                        const isReplacing = replacingProdKey === itemKey;
                        return (
                          <div key={itemKey} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 font-mono">
                              <span className="min-w-0 truncate">
                                {it.product.name} × {it.quantity} <span className="text-muted-foreground">({unitLabel})</span>
                                {it.isVipPrice && (
                                  <span className="ml-1.5 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-500 font-sans font-bold">
                                    VIP
                                  </span>
                                )}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {products.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setReplacingProdKey(isReplacing ? null : itemKey)}
                                    className="font-sans text-[10px] text-muted-foreground hover:text-primary underline decoration-dotted"
                                    title="Noto'g'ri tovar bo'lsa almashtirib AI ga o'rgating"
                                  >
                                    {isReplacing ? "Yopish" : "Almashtir"}
                                  </button>
                                )}
                                <span className="font-semibold">
                                  {fmtMoney(Math.round(it.quantity * it.unitPrice))}
                                </span>
                              </div>
                            </div>
                            {isReplacing && (
                              <div className="flex items-center gap-1.5 bg-muted/40 rounded px-2 py-1 font-sans">
                                <span className="text-[10px] text-muted-foreground shrink-0">To&apos;g&apos;ri tovar:</span>
                                <select
                                  className="h-7 flex-1 rounded border bg-background px-1.5 text-[11px]"
                                  defaultValue=""
                                  onChange={(e) => {
                                    const nextProd = products.find((p) => p.id === e.target.value);
                                    if (!nextProd) return;
                                    // Agar foydalanuvchi qisqa so'z yozgan bo'lsa (mijoz/son/to'lovdan tashqari) — lug'atga eslab qolamiz
                                    const oldNameLower = it.product.name.toLowerCase();
                                    const custNameLower = parsed.customer?.name.toLowerCase() ?? "";
                                    const cleanedAlias = cmdInput
                                      .toLowerCase()
                                      .replace(custNameLower, " ")
                                      .replace(/\b(\d+(?:[.,]\d+)?|ta|dona|pachka|kg|kilo|blok|qop|litr|qarzga|nasiya|naqd|click|karta|ming)\b/gi, " ")
                                      .trim();
                                    if (cleanedAlias.length >= 2 && cleanedAlias.length <= 24 && cleanedAlias !== oldNameLower) {
                                      setAliases(saveAiProductAlias(cleanedAlias, nextProd));
                                      toast.success(`O'rgatildi: "${cleanedAlias}" = ${nextProd.name}`);
                                    } else {
                                      toast.success(`${nextProd.name} ga almashtirildi`);
                                    }
                                    if (cmdInput.toLowerCase().includes(oldNameLower)) {
                                      setCmdInput(cmdInput.replace(new RegExp(oldNameLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), nextProd.name));
                                    } else if (cleanedAlias) {
                                      setCmdInput(cmdInput.replace(new RegExp(cleanedAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), nextProd.name));
                                    }
                                    setReplacingProdKey(null);
                                  }}
                                >
                                  <option value="">Tanlang...</option>
                                  {products
                                    .filter((p) => !p.deleted_at && p.id !== it.product.id)
                                    .map((p) => (
                                      <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                    {parsed.discountAmount && parsed.discountAmount > 0 && (
                      <div className="flex justify-between font-mono text-amber-500">
                        <span>Chegirma:</span>
                        <span>-{fmtMoney(parsed.discountAmount)}</span>
                      </div>
                    )}
                    {parsed.items.length > 0 && (
                      <>
                        <div className="flex justify-between border-t pt-1 font-mono font-bold text-primary">
                          <span>JAMI:</span>
                          <span>{fmtMoney(parsed.totalEstimated)}</span>
                        </div>
                        {parsed.paymentMode === "partial" && parsed.paidAmount !== null && (
                          <div className="flex justify-between text-[11px] font-mono text-muted-foreground">
                            <span>To&apos;landi: <b className="text-emerald-600 dark:text-emerald-400">{fmtMoney(Math.min(parsed.paidAmount, parsed.totalEstimated))}</b></span>
                            <span>Qarzga: <b className="text-amber-600 dark:text-amber-400">{fmtMoney(Math.max(0, parsed.totalEstimated - parsed.paidAmount))}</b></span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  {parsed.warnings.length > 0 && (
                    <div className="text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{parsed.warnings.join(" · ")}</span>
                    </div>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || parsed.items.length === 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Savatga solish (Tasdiqlashdan oldin ko&apos;rasiz)
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "expense" && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <Wallet className="h-3.5 w-3.5" /> RASXOD BUYRUQ ANIQLANDI
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {parsed.scope === "company" ? "🏢 Ishxona budjeti" : "👤 O'zim uchun"}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center font-mono bg-card/70 rounded-lg border p-2.5">
                    <span>{parsed.category}</span>
                    <span className="text-base font-bold text-amber-700 dark:text-amber-400">
                      -{fmtMoney(parsed.amount)}
                    </span>
                  </div>
                  {parsed.warnings.length > 0 && (
                    <div className="text-rose-600 dark:text-rose-400">{parsed.warnings.join(" · ")}</div>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || parsed.amount <= 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Rasxodni saqlash
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "payment" && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <Wallet className="h-3.5 w-3.5" /> QARZ TO&apos;LOVI ANIQLANDI
                    </span>
                    <Badge variant="outline" className="text-[10px] uppercase">
                      {parsed.method === "click" ? "Click" : "Naqd"}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center font-mono bg-card/70 rounded-lg border p-2.5">
                    <span>{parsed.customer ? parsed.customer.name : "Mijoz topilmadi"}</span>
                    <span className="text-base font-bold text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(parsed.amount)}
                    </span>
                  </div>
                  {parsed.warnings.length > 0 && (
                    <div className="text-rose-600 dark:text-rose-400">{parsed.warnings.join(" · ")}</div>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || !parsed.customer || parsed.amount <= 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> To&apos;lovni qabul qilish
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "promise" && (
                <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                      <CalendarClock className="h-3.5 w-3.5" /> QARZ VA&apos;DA SANASI
                    </span>
                    <Badge variant="outline" className="text-[10px]">{parsed.daysLabel}</Badge>
                  </div>
                  <div className="flex justify-between items-center bg-card/70 rounded-lg border p-2.5">
                    <span className="font-semibold">{parsed.customer ? parsed.customer.name : "Mijoz topilmadi"}</span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">{parsed.promiseDateIso}</span>
                  </div>
                  {parsed.warnings.length > 0 && <div className="text-rose-500">{parsed.warnings.join(" · ")}</div>}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || !parsed.customer}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Va&apos;da sanasini saqlash
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "price_update" && (
                <div className="rounded-xl border border-violet-500/40 bg-violet-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
                      <Tag className="h-3.5 w-3.5" /> NARXNI YANGILASH
                    </span>
                    <Badge variant="outline" className="text-[10px]">{parsed.isKgPrice ? "Kilogramm" : "Asosiy birlik"}</Badge>
                  </div>
                  <div className="flex justify-between items-center bg-card/70 rounded-lg border p-2.5 font-mono">
                    <span className="font-sans font-semibold">{parsed.product ? parsed.product.name : "Tovar topilmadi"}</span>
                    <span className="font-bold text-violet-600 dark:text-violet-400">{fmtMoney(parsed.newPrice)}</span>
                  </div>
                  {parsed.warnings.length > 0 && <div className="text-rose-500">{parsed.warnings.join(" · ")}</div>}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || !parsed.product || parsed.newPrice <= 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Yangi narxni qo&apos;llash
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "stock_in" && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5" /> OMBORGA KIRIM
                    </span>
                    <Badge variant="outline" className="text-[10px]">{parsed.items.length} xil tovar</Badge>
                  </div>
                  <div className="rounded-lg bg-card/70 border p-2 space-y-1 font-mono">
                    {parsed.items.map((it) => (
                      <div key={it.product.id} className="flex justify-between">
                        <span className="font-sans font-medium">{it.product.name}</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">+{it.quantity} {it.unit}</span>
                      </div>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || parsed.items.length === 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Omborga qo&apos;shish
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "return" && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                      <RotateCcw className="h-3.5 w-3.5" /> VOZVRAT (QAYTARISH)
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {parsed.refundMethod === "cash_refund" ? "Naqd qaytarish" : "Qarzdan chegirish"}
                    </Badge>
                  </div>
                  <div>Mijoz: <b>{parsed.customer ? parsed.customer.name : "Tanlanmadi"}</b></div>
                  <div className="rounded-lg bg-card/70 border p-2 space-y-1 font-mono">
                    {parsed.items.map((it) => (
                      <div key={it.product.id} className="flex justify-between">
                        <span>{it.product.name} × {it.quantity} ({it.unit})</span>
                        <span>{fmtMoney(Math.round(it.quantity * it.unitPrice))}</span>
                      </div>
                    ))}
                  </div>
                  {parsed.warnings.length > 0 && <div className="text-rose-500">{parsed.warnings.join(" · ")}</div>}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || !parsed.customer || parsed.items.length === 0}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Vozvratni rasmiylashtirish
                  </Button>
                </div>
              )}

              {parsed && parsed.kind === "remind" && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <Send className="h-3.5 w-3.5" /> MIJOZGA XABAR / ESLATMA
                    </span>
                    <Badge variant="outline" className="text-[10px] uppercase">{parsed.channel}</Badge>
                  </div>
                  <div>Qabul qiluvchi: <b>{parsed.customer ? parsed.customer.name : "Topilmadi"}</b></div>
                  <div className="rounded-lg bg-card border p-2 italic text-muted-foreground">&quot;{parsed.messageText}&quot;</div>
                  {parsed.warnings.length > 0 && <div className="text-rose-500">{parsed.warnings.join(" · ")}</div>}
                  <Button
                    type="button"
                    size="sm"
                    disabled={applying || !parsed.customer}
                    onClick={() => void handleConfirmCommand()}
                    className="w-full gap-1.5"
                  >
                    <Send className="h-4 w-4" /> Xabarni yuborish
                  </Button>
                </div>
              )}
            </TabsContent>

            <TabsContent value="forecast" className="mt-0 space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <CalendarClock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  Bugun kirish / eslatish kerak mijozlar ({insights.customerAlerts.length})
                </div>
                {insights.customerAlerts.length === 0 ? (
                  <div className="rounded-lg border p-4 text-center text-xs text-muted-foreground">
                    Kechikkan qarz va&apos;dasi yoki muddati kelgan qayta buyurtma hozircha yo&apos;q.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {insights.customerAlerts.map((a) => (
                      <div
                        key={a.customer.id}
                        className="rounded-lg border bg-card p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{a.customer.name}</span>
                            {a.isPromiseOverdue && (
                              <Badge variant="outline" className="text-[10px] border-rose-500/40 text-rose-600 dark:text-rose-400">
                                Va&apos;da: {a.customer.debt_promise_date}
                              </Badge>
                            )}
                            {a.isDueToday && (
                              <Badge variant="outline" className="text-[10px] border-sky-500/40 text-sky-600 dark:text-sky-400">
                                Har {a.avgIntervalDays} kunda ({a.daysSinceLastBuy} kun o&apos;tdi)
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                            Odatiy: {a.usualItemsSummary} · Qarz: {fmtMoney(a.customer.balance)}
                          </div>
                        </div>
                        {onApplySaleCommand && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] shrink-0"
                            onClick={() => {
                              const firstSale = sales.find(
                                (s) => s.customer_id === a.customer.id && s.status === "completed" && !s.deleted_at
                              );
                              const items = (firstSale?.items ?? [])
                                .map((it) => {
                                  const prod = products.find((p) => p.id === it.product_id);
                                  if (!prod) return null;
                                  const u = it.unit || getProductUnit(prod.name, prod.category, prod.unit);
                                  const vipUnit = customerPriceMap.get(`${a.customer.id}::${prod.id}::${u}`);
                                  const vipBase = u !== "kg" ? customerPriceMap.get(`${a.customer.id}::${prod.id}`) : undefined;
                                  const unitPrice =
                                    vipUnit ??
                                    vipBase ??
                                    (u === "kg" && prod.kg_sell_price && prod.kg_sell_price > 0
                                      ? prod.kg_sell_price
                                      : prod.sell_price);
                                  return { product: prod, quantity: it.quantity, unitPrice, unit: u };
                                })
                                .filter((x): x is NonNullable<typeof x> => Boolean(x));
                              onApplySaleCommand({
                                customer: a.customer,
                                items,
                                paymentMode: "cash",
                                paidAmount: null,
                              });
                              onOpenChange(false);
                              toast.success(`${a.customer.name} savatga tayyorlandi`);
                            }}
                          >
                            Savatga
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Package className="h-3.5 w-3.5 text-primary" />
                    Ertalabki Yuk Rejasi (Bot zakazlar + 7 kunlik prognoz)
                  </div>
                  {insights.morningLoadPlan.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => {
                          const lines = [
                            `🚚 ERTALABKI YUK REJASI (${insights.todayIso}):`,
                            ...insights.morningLoadPlan.map(
                              (m, idx) =>
                                `${idx + 1}. ${m.productName}: ${m.recommendedLoadQty} ${m.unit}` +
                                (m.tgQty > 0 ? ` (Bot: ${m.tgQty})` : "") +
                                (m.shortageQty > 0 ? ` ⚠️ Astatka kam (${m.currentStock})` : "")
                            ),
                          ].join("\n");
                          void navigator.clipboard.writeText(lines);
                          toast.success("Yuklash ro'yxati nusxalandi!");
                        }}
                      >
                        <Copy className="h-3 w-3" /> Yuk xati
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] gap-1"
                        onClick={async () => {
                          const s = loadTelegramSettings();
                          const bossIds = parseBossChatIds(s.bossChatIds);
                          if (!s.botToken || bossIds.length === 0) {
                            toast.info("Sozlamalarda Telegram Bot Token va Boshliq Chat ID ni kiriting");
                            return;
                          }
                          const lines = [
                            `🚚 SAVDOPRO AI — ERTALABKI YUK REJASI (${insights.todayIso})`,
                            ...insights.morningLoadPlan.map(
                              (m, idx) =>
                                `${idx + 1}. ${m.productName}: ${m.recommendedLoadQty} ${m.unit}${m.tgQty > 0 ? ` (Bot: ${m.tgQty})` : ""}`
                            ),
                          ].join("\n");
                          let sent = 0;
                          for (const cid of bossIds) {
                            const r = await sendTelegramDirectMessage(s.botToken, cid, lines);
                            if (r.ok) sent++;
                          }
                          if (sent > 0) toast.success(`Yuk rejasi ${sent} ta Boshliq chatiga yuborildi!`);
                          else toast.error("Telegramga yuborib bo'lmadi");
                        }}
                      >
                        <Send className="h-3 w-3" /> Boshliqqa
                      </Button>
                    </div>
                  )}
                </div>
                {insights.morningLoadPlan.length === 0 ? (
                  <div className="rounded-lg border p-4 text-center text-xs text-muted-foreground">
                    Prognoz yoki kutilayotgan bot zakazlar hali to&apos;planmoqda.
                  </div>
                ) : (
                  <div className="rounded-lg border overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground">
                        <tr>
                          <th className="px-2.5 py-1.5 text-left">Mahsulot</th>
                          <th className="px-2.5 py-1.5 text-right">Bot zakaz</th>
                          <th className="px-2.5 py-1.5 text-right">Prognoz</th>
                          <th className="px-2.5 py-1.5 text-right">Tavsiya yuk</th>
                          <th className="px-2.5 py-1.5 text-right">Astatka</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono">
                        {insights.morningLoadPlan.map((m) => (
                          <tr key={m.key}>
                            <td className="px-2.5 py-1.5 font-sans font-medium">{m.productName}</td>
                            <td className="px-2.5 py-1.5 text-right text-sky-500 font-semibold">
                              {m.tgQty > 0 ? `${m.tgQty} ${m.unit}` : "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                              {m.forecastQty > 0 ? `${m.forecastQty} ${m.unit}` : "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-bold text-primary">
                              {m.recommendedLoadQty} {m.unit}
                            </td>
                            <td
                              className={cn(
                                "px-2.5 py-1.5 text-right",
                                m.shortageQty > 0 ? "text-rose-600 dark:text-rose-400 font-bold" : "text-muted-foreground"
                              )}
                            >
                              <div>{m.currentStock} {m.unit}</div>
                              {m.daysRemaining !== null && m.daysRemaining <= 4 && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-sans font-semibold">
                                  ~{m.daysRemaining} kun
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {insights.dailyRouteStops.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-emerald-500" />
                      AI Kunlik Marshrut ({insights.dailyRouteStops.length} bekat
                      {insights.dailyRouteTotalKm > 0 ? ` · ~${insights.dailyRouteTotalKm} km` : ""})
                    </div>
                    <div className="flex items-center gap-1.5">
                      {insights.dailyRouteStops.some((s) => s.latitude !== null && s.longitude !== null) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] gap-1"
                          onClick={() => {
                            const gps = insights.dailyRouteStops.filter(
                              (s) => s.latitude !== null && s.longitude !== null
                            );
                            if (gps.length === 0) return;
                            const dest = gps[gps.length - 1];
                            const wps = gps.slice(0, -1).map((x) => `${x.latitude},${x.longitude}`).join("|");
                            const mapUrl = `https://www.google.com/maps/dir/?api=1&destination=${dest.latitude},${dest.longitude}${wps ? `&waypoints=${encodeURIComponent(wps)}` : ""}`;
                            window.open(mapUrl, "_blank", "noopener,noreferrer");
                          }}
                        >
                          <Navigation className="h-3 w-3" /> Maps marshrut
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => {
                          const text = [
                            `📍 SAVDOPRO AI KUNLIK MARSHRUT (${insights.todayIso}):`,
                            ...insights.dailyRouteStops.map((st, idx) => {
                              const d = st.distanceFromPrevKm !== null && idx > 0 ? ` (+${st.distanceFromPrevKm} km)` : "";
                              return `${idx + 1}. ${st.customerName}${d}${st.address ? ` (${st.address})` : ""} — ${st.tgOrderSummary ? `Zakaz: ${st.tgOrderSummary}` : st.reasons[0] || ""}`;
                            }),
                          ].join("\n");
                          void navigator.clipboard.writeText(text);
                          toast.success("Marshrut ro'yxati nusxalandi!");
                        }}
                      >
                        <Copy className="h-3 w-3" /> Nusxa
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {insights.dailyRouteStops.slice(0, 8).map((st, idx) => (
                      <div key={st.customerId} className="rounded-lg border bg-card px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary/15 text-primary text-[10px] font-bold shrink-0">
                              {idx + 1}
                            </span>
                            <span className="truncate">{st.customerName}</span>
                            {st.distanceFromPrevKm !== null && idx > 0 && (
                              <span className="text-[10px] font-mono text-muted-foreground">
                                ~{st.distanceFromPrevKm} km
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {st.tgOrderSummary ? `📦 ${st.tgOrderSummary} · ` : ""}
                            {st.reasons.join(" · ")}
                            {st.balance > 0 ? ` · Qarz: ${fmtMoney(st.balance)}` : ""}
                          </div>
                        </div>
                        {st.latitude !== null && st.longitude !== null && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${st.latitude},${st.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] hover:bg-muted"
                          >
                            <MapPin className="h-3 w-3 text-emerald-500" /> Xarita
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {insights.coolingCustomers.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-sky-500" />
                    Sovib qolayotgan do&apos;konlar ({insights.coolingCustomers.length})
                  </div>
                  <div className="space-y-1.5">
                    {insights.coolingCustomers.map((c) => (
                      <div key={c.customer.id} className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">
                            {c.customer.name}{" "}
                            <span className="text-[11px] font-normal text-sky-500">
                              ({c.daysSinceLastBuy} kun o&apos;tdi · har {c.avgIntervalDays} kunda olardi)
                            </span>
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate">
                            Oxirgi: {c.usualItemsSummary}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] gap-1"
                            onClick={async () => {
                              const link = await getCustomerTelegramLink(c.customer.id);
                              const settings = loadTelegramSettings();
                              if (!settings.botToken || !link?.telegramChatId || link.linkStatus !== "linked") {
                                toast.info("Telegram ulanmagan — SMS yoki nusxa ko'chirishdan foydalaning");
                                return;
                              }
                              const res = await enqueueAndSendTelegramMessage({
                                customerId: c.customer.id,
                                customerName: c.customer.name,
                                eventType: "reminder",
                                telegramChatId: link.telegramChatId,
                                formattedText: c.reengageMessage,
                                idempotencyKey: `churn-${c.customer.id}-${insights.todayIso}`,
                              });
                              if (res.sent) toast.success(`${c.customer.name} ga yo'qlov xabari yuborildi!`);
                              else toast.info("Navbatga qo'yildi");
                            }}
                          >
                            <Send className="h-3 w-3" /> Yo&apos;qlash
                          </Button>
                          {c.customer.phone && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 text-[11px] px-2"
                              onClick={() => {
                                sendDeviceSms(c.customer.phone!, c.reengageMessage, false);
                              }}
                              title="SMS yuborish"
                            >
                              <MessageSquare className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </TabsContent>

            <TabsContent value="risk" className="mt-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted-foreground flex-1 min-w-[200px]">
                  AI to&apos;lov muddatidan o&apos;tgan yoki qarzi ketma-ket oshib borayotgan mijozlarni ajratadi.
                </div>
                {insights.creditRisks.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px] gap-1 shrink-0"
                    onClick={async () => {
                      const s = loadTelegramSettings();
                      const bossIds = parseBossChatIds(s.bossChatIds);
                      const report = [
                        `🚨 SAVDOPRO AI — QARZ XAVFI HISOBOTI (${insights.todayIso})`,
                        ...insights.creditRisks.slice(0, 10).map(
                          (r, idx) =>
                            `${idx + 1}. ${r.customer.name} (${r.level === "high" ? "🔴 Yuqori" : "🟠 O'rta"}): ${fmtMoney(r.customer.balance)} — ${r.reasons[0] || ""}`
                        ),
                      ].join("\n");
                      if (!s.botToken || bossIds.length === 0) {
                        void navigator.clipboard.writeText(report);
                        toast.info("Bot ulanmagan — hisobot nusxalandi!");
                        return;
                      }
                      let sent = 0;
                      for (const cid of bossIds) {
                        const r = await sendTelegramDirectMessage(s.botToken, cid, report);
                        if (r.ok) sent++;
                      }
                      if (sent > 0) toast.success(`Xavf hisoboti ${sent} ta Boshliq chatiga yuborildi!`);
                      else toast.error("Telegramga yuborib bo'lmadi");
                    }}
                  >
                    <Send className="h-3 w-3" /> Boshliqqa hisobot
                  </Button>
                )}
              </div>
              {insights.creditRisks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "all" as const, label: `Hammasi (${insights.creditRisks.length})` },
                    {
                      id: "high" as const,
                      label: `Yuqori xavf (${insights.creditRisks.filter((r) => r.level === "high").length})`,
                    },
                    {
                      id: "overdue" as const,
                      label: `Va'da o'tgan (${insights.creditRisks.filter((r) => r.reasons.some((rs) => rs.toLowerCase().includes("va'da"))).length})`,
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setRiskFilter(f.id)}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                        riskFilter === f.id
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-muted/40 text-muted-foreground hover:bg-muted"
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
              {(() => {
                const visibleRisks = insights.creditRisks.filter((r) => {
                  if (riskFilter === "high") return r.level === "high";
                  if (riskFilter === "overdue") return r.reasons.some((rs) => rs.toLowerCase().includes("va'da"));
                  return true;
                });
                if (visibleRisks.length === 0) {
                  return (
                    <div className="rounded-lg border p-6 text-center text-xs text-muted-foreground">
                      {insights.creditRisks.length === 0
                        ? "Hozircha xavfli yoki to'lovdan kechikkan qarzdorlar aniqlanmadi."
                        : "Bu filtr bo'yicha mijoz topilmadi."}
                    </div>
                  );
                }
                return (
                <div className="space-y-2">
                  {visibleRisks.map((r) => (
                    <div
                      key={r.customer.id}
                      className={cn(
                        "rounded-xl border p-3 space-y-2 text-xs",
                        r.level === "high" ? "border-rose-500/40 bg-rose-500/5" : "border-amber-500/40 bg-amber-500/5"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold flex items-center gap-1.5 flex-wrap">
                            <span>{r.customer.name}</span>
                            <Badge variant={r.level === "high" ? "destructive" : "outline"} className="text-[10px]">
                              {r.level === "high" ? "Yuqori xavf" : "O'rta xavf"} ({r.score})
                            </Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {r.reasons.join(" · ")}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-rose-500 shrink-0">
                          {fmtMoney(r.customer.balance)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-card border px-2.5 py-2 text-[11px] text-muted-foreground italic">
                        &quot;{r.reminderMessage}&quot;
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] gap-1"
                          onClick={async () => {
                            const link = await getCustomerTelegramLink(r.customer.id);
                            const settings = loadTelegramSettings();
                            if (!settings.botToken || !link?.telegramChatId || link.linkStatus !== "linked") {
                              toast.info("Bu mijoz Telegram botga ulanmagan — SMS yoki nusxa ko'chirishdan foydalaning");
                              return;
                            }
                            const res = await enqueueAndSendTelegramMessage({
                              customerId: r.customer.id,
                              customerName: r.customer.name,
                              eventType: "reminder",
                              telegramChatId: link.telegramChatId,
                              formattedText: r.reminderMessage,
                              idempotencyKey: `risk-rem-${r.customer.id}-${insights.todayIso}`,
                            });
                            if (res.sent) toast.success(`${r.customer.name} Telegramiga eslatma yuborildi!`);
                            else if (res.enqueued) toast.info("Internet ulanishi bilan navbatdan yuboriladi");
                            else toast.error(res.error || "Telegramga yuborishda xatolik");
                          }}
                        >
                          <Send className="h-3 w-3" /> Telegram
                        </Button>
                        {r.customer.phone && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] gap-1"
                            onClick={() => {
                              const res = sendDeviceSms(r.customer.phone!, r.reminderMessage, false);
                              if (res.ok) toast.success("SMS oynasi ochildi");
                              else toast.error(res.error || "SMS yuborilmadi");
                            }}
                          >
                            <MessageSquare className="h-3 w-3" /> SMS
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px] gap-1"
                          onClick={() => {
                            void navigator.clipboard.writeText(r.reminderMessage);
                            toast.success("Matn nusxalandi");
                          }}
                        >
                          <Copy className="h-3 w-3" /> Nusxa
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                );
              })()}
            </TabsContent>

            <TabsContent value="qa" className="mt-0 space-y-3">
              {ttsDiag.isNative && !ttsDiag.hasUzbekVoice && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-amber-800 dark:text-amber-200">
                    Telefonda Google <b>O&apos;zbek (uz-UZ)</b> ovoz paketi yo&apos;q — vaqtincha turkcha fonetika ishlayapti.
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[10px] shrink-0"
                    onClick={() => openNativeTtsSettings()}
                  >
                    O&apos;zbek ovozini yuklash
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {[
                  "AI yaxshimi yoki agentlar?",
                  "Bugungi xulosa va maslahat ber",
                  "Menda qanaqa mahsulotlar bor?",
                  "Shu haftada qancha savdo bo'ldi?",
                  "Bugungi kassa va tayyor pul qancha?",
                  "Kecha va bugun taqqoslash",
                  "Bugungi marshrut qayerga?",
                  "Qaysi tovarlar tugayapti?",
                  "Eng katta qarzdorlar kimlar?",
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => askQuestion(q)}
                    className="text-[11px] rounded-full border bg-muted/40 hover:bg-muted px-2.5 py-1 text-left transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border bg-muted/20 p-3 min-h-[160px] max-h-[260px] overflow-y-auto space-y-2 text-xs">
                {qaMessages.length === 0 ? (
                  <div className="text-center text-muted-foreground py-8">
                    Yuqoridagi tayyor savollardan birini bosing yoki pastga savolingizni yozing — javob to&apos;liq lokal bazadan hisoblanadi.
                  </div>
                ) : (
                  qaMessages.map((msg, i) => (
                    <div
                      key={i}
                      className={cn(
                        "rounded-lg px-3 py-2 whitespace-pre-line",
                        msg.role === "user"
                          ? "bg-primary/15 text-foreground ml-8 font-medium"
                          : "bg-card border mr-4 font-sans leading-relaxed"
                      )}
                    >
                      <div>{msg.text}</div>
                      {msg.role === "ai" && (
                        <div className="mt-1.5 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              const ok = speakTextAloud(msg.text);
                              if (!ok) toast.info("Bu qurilmada ovozli o'qish qo'llab-quvvatlanmadi");
                            }}
                            className="inline-flex items-center gap-1 rounded-md border bg-muted/40 hover:bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <Volume2 className="h-3 w-3" /> O&apos;qib berish
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  askQuestion(qaQuestion);
                }}
                className="flex gap-2"
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void askByVoice()}
                  className={cn("h-9 px-2.5 shrink-0", qaListening && "text-rose-500 border-rose-500/50 animate-pulse")}
                  title="Ovoz bilan savol berish"
                >
                  <Mic className="h-3.5 w-3.5" />
                </Button>
                <Input
                  value={qaQuestion}
                  onChange={(e) => setQaQuestion(e.target.value)}
                  placeholder="O'zbek tilida savol yozing yoki gapiring..."
                  className="h-9 text-xs"
                />
                <Button type="submit" size="sm" className="h-9 px-3">
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </form>
            </TabsContent>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
