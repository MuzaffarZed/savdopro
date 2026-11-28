import { localDateISO } from "./format";

/**
 * Deterministic Fintech Accounting Engine for SavdoPro
 * Xisob-kitobda suzuvchi vergul (IEEE-754) va vaqt zonasi (UTC+5) xatolarini 100% yo'qotadi.
 * Dasturchi: MuzaffarZed
 */

export function safeNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/** Round quantity cleanly up to 3 decimal places */
export function roundQty(val: unknown): number {
  const n = safeNumber(val, 0);
  if (n <= 0) return 0;
  return Math.round(n * 1000) / 1000;
}

/** Round UZS amount cleanly to 2 decimal places (prevents 0.1+0.2 drift while supporting fractional if needed) */
export function roundMoney(val: unknown): number {
  const n = safeNumber(val, 0);
  return Math.round(n * 100) / 100;
}

/** Local timezone [startMs, endMs] inclusive bounds for YYYY-MM-DD */
export function dayBoundsMs(dateISO: string): [number, number] {
  const parts = dateISO.split("-").map((x) => parseInt(x, 10));
  if (parts.length !== 3 || parts.some((p) => Number.isNaN(p))) {
    const today = localDateISO();
    return dayBoundsMs(today);
  }
  const [y, m, d] = parts;
  const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  const end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  return [start, end];
}

export interface CartCalcInputItem {
  product_id: string;
  quantity: number;
  sell_price: number;
  cost_price?: number;
  /** Exact user-entered total for this line (when user edits "Jami" box directly) */
  custom_total?: number;
}

export interface CalculatedSaleLine {
  product_id: string;
  quantity: number;
  sell_price: number;
  cost_price: number;
  line_total: number;
  line_cost: number;
}

export interface SaleCalculationInput {
  items: CartCalcInputItem[];
  discount_type: "amount" | "percent";
  discount_value: number;
  payment_method: "cash" | "click" | "split";
  amount_paid_raw: string; // "" means full payment
  cash_paid_raw?: string;
  click_paid_raw?: string;
}

export interface SaleCalculationResult {
  lines: CalculatedSaleLine[];
  subtotal: number;
  discount_amount: number;
  total_sale: number;
  total_cost: number;
  profit: number;
  amount_paid: number;
  cash_paid: number;
  click_paid: number;
  /** Customer-facing debt (>= 0) stored on sale */
  remaining_debt: number;
  /** Net effect on customer balance: >0 adds debt, <0 reduces existing debt (overpayment) */
  net_debt_delta: number;
  /** Normalized method stored on sale row for compatibility */
  stored_method: "cash" | "click";
}

export function calculateLineTotal(item: CartCalcInputItem): number {
  const qty = roundQty(item.quantity);
  if (qty <= 0) return 0;
  if (item.custom_total !== undefined && Number.isFinite(item.custom_total)) {
    return Math.max(0, Math.round(item.custom_total));
  }
  return Math.max(0, Math.round(qty * Math.max(0, safeNumber(item.sell_price, 0))));
}

export function calculateSaleFinancials(input: SaleCalculationInput): SaleCalculationResult {
  const lines: CalculatedSaleLine[] = input.items
    .map((item) => {
      const qty = roundQty(item.quantity);
      const lineTotal = calculateLineTotal(item);
      const effectivePrice =
        qty > 0
          ? item.custom_total !== undefined
            ? roundMoney(lineTotal / qty)
            : Math.max(0, safeNumber(item.sell_price, 0))
          : 0;
      const costPrice = Math.max(0, safeNumber(item.cost_price, 0));
      const lineCost = Math.round(qty * costPrice);
      return {
        product_id: item.product_id,
        quantity: qty,
        sell_price: effectivePrice,
        cost_price: costPrice,
        line_total: lineTotal,
        line_cost: lineCost,
      };
    })
    .filter((l) => l.quantity > 0);

  const subtotal = lines.reduce((acc, l) => acc + l.line_total, 0);
  const total_cost = lines.reduce((acc, l) => acc + l.line_cost, 0);

  const rawDisc = Math.max(0, safeNumber(input.discount_value, 0));
  const discount_amount =
    input.discount_type === "percent"
      ? Math.min(subtotal, Math.round((subtotal * Math.min(100, rawDisc)) / 100))
      : Math.min(subtotal, Math.round(rawDisc));

  const total_sale = Math.max(0, subtotal - discount_amount);
  const profit = total_sale - total_cost;

  let cash_paid = 0;
  let click_paid = 0;
  let amount_paid = 0;
  let stored_method: "cash" | "click" = "cash";

  if (input.payment_method === "split") {
    cash_paid = Math.max(0, Math.round(safeNumber(input.cash_paid_raw, 0)));
    click_paid = Math.max(0, Math.round(safeNumber(input.click_paid_raw, 0)));
    amount_paid = cash_paid + click_paid;
    stored_method = click_paid > cash_paid ? "click" : "cash";
  } else {
    const paidVal =
      input.amount_paid_raw.trim() === ""
        ? total_sale
        : Math.max(0, Math.round(safeNumber(input.amount_paid_raw, 0)));
    amount_paid = paidVal;
    if (input.payment_method === "click") {
      click_paid = paidVal;
      stored_method = "click";
    } else {
      cash_paid = paidVal;
      stored_method = "cash";
    }
  }

  const net_debt_delta = total_sale - amount_paid;
  const remaining_debt = Math.max(0, net_debt_delta);

  return {
    lines,
    subtotal,
    discount_amount,
    total_sale,
    total_cost,
    profit,
    amount_paid,
    cash_paid,
    click_paid,
    remaining_debt,
    net_debt_delta,
    stored_method,
  };
}

/**
 * Authoritative double-entry customer balance recomputation:
 * balance = opening_balance + sum(completed sales: total_sale - amount_paid) - sum(debt_only_payments: amount)
 */
export function computeCustomerBalance(params: {
  opening_balance: number;
  completedSales: Array<{ total_sale: number; amount_paid: number; status?: string }>;
  debtOnlyPayments: Array<{ amount: number; sale_id?: string | null }>;
}): number {
  let bal = safeNumber(params.opening_balance, 0);
  for (const s of params.completedSales) {
    if (s.status && s.status !== "completed") continue;
    bal += safeNumber(s.total_sale, 0) - safeNumber(s.amount_paid, 0);
  }
  for (const p of params.debtOnlyPayments) {
    if (p.sale_id) continue;
    bal -= safeNumber(p.amount, 0);
  }
  return roundMoney(bal);
}
