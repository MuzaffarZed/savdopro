import { BUSINESS_DAY_CUTOFF_HOUR, localDateISO } from "./format";

/**
 * Deterministic Fintech Accounting Engine for SavdoPro
 * Xisob-kitobda suzuvchi vergul (IEEE-754) va vaqt zonasi (02:00 savdo kuni) xatolarini 100% yo'qotadi.
 * Dasturchi: MuzaffarZed
 */

export function safeNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Xavfsiz kalkulyator ifodasini hisoblash (eval() siz!):
 * Masalan: "500000+350000", "5*30+12", "1 200 000 - 50 000", "(10+5)*24000"
 */
export function evaluateCalcExpression(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/\s+/g, "")
    .replace(/,/g, ".")
    .replace(/[×х]/gi, "*")
    .replace(/[÷:]/g, "/");
  if (!cleaned) return null;
  if (!/^[0-9+\-*/().]+$/.test(cleaned)) return null;

  // Shunting-yard / recursive descent parser for +, -, *, / and parentheses
  let pos = 0;

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < cleaned.length && (cleaned[pos] === "+" || cleaned[pos] === "-")) {
      const op = cleaned[pos++];
      // Ignore trailing binary operator while user is still typing (e.g. "500000+")
      if (pos >= cleaned.length) return left;
      const right = parseTerm();
      if (right === null) return left;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < cleaned.length && (cleaned[pos] === "*" || cleaned[pos] === "/")) {
      const op = cleaned[pos++];
      if (pos >= cleaned.length) return left;
      const right = parseFactor();
      if (right === null) return left;
      if (op === "/") {
        if (Math.abs(right) < 1e-9) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parseFactor = (): number | null => {
    if (pos >= cleaned.length) return null;
    if (cleaned[pos] === "+") {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === "-") {
      pos++;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (cleaned[pos] === "(") {
      pos++;
      const inner = parseExpression();
      if (pos < cleaned.length && cleaned[pos] === ")") pos++;
      return inner;
    }
    const start = pos;
    let dots = 0;
    while (pos < cleaned.length && ((cleaned[pos] >= "0" && cleaned[pos] <= "9") || cleaned[pos] === ".")) {
      if (cleaned[pos] === ".") {
        dots++;
        if (dots > 1) return null;
      }
      pos++;
    }
    if (pos === start) return null;
    const num = Number(cleaned.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpression();
  if (result === null || !Number.isFinite(result)) return null;
  return result;
}

export function parseNumericOrCalc(raw: string | undefined, fallback = 0): number {
  if (!raw || !raw.trim()) return fallback;
  const evaluated = evaluateCalcExpression(raw);
  return evaluated !== null && Number.isFinite(evaluated) ? evaluated : fallback;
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

/**
 * Ish kuni [startMs, endMs] oralig'i: YYYY-MM-DD 02:00:00.000 dan keyingi kun 01:59:59.999 gacha!
 */
export function dayBoundsMs(dateISO: string): [number, number] {
  const parts = dateISO.split("-").map((x) => parseInt(x, 10));
  if (parts.length !== 3 || parts.some((p) => Number.isNaN(p))) {
    const today = localDateISO();
    return dayBoundsMs(today);
  }
  const [y, m, d] = parts;
  const start = new Date(y, m - 1, d, BUSINESS_DAY_CUTOFF_HOUR, 0, 0, 0).getTime();
  const end = new Date(y, m - 1, d + 1, BUSINESS_DAY_CUTOFF_HOUR, 0, 0, 0).getTime() - 1;
  return [start, end];
}

export interface CartCalcInputItem {
  product_id: string;
  unit?: string | null;
  quantity: number;
  sell_price: number;
  cost_price?: number;
  /** Exact user-entered total for this line (when user edits "Jami" box directly) */
  custom_total?: number;
}

export interface CalculatedSaleLine {
  product_id: string;
  unit?: string | null;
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
  /** Jami summadan yana qancha pul yetmagani (>= 0) -> qarzga yoziladi */
  shortfall: number;
  /** Jami summadan ortiqcha kiritilgan summa (>= 0) -> eski qarzni yopadi yoki qaytim */
  overpaid: number;
  /** Necha foiz to'landi (0..100) */
  covered_percent: number;
  /** Foydalanuvchi summani qo'lda kiritdimi (yoki bo'sh = avto to'liq) */
  is_explicit_payment: boolean;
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
        unit: item.unit ?? null,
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
  let is_explicit_payment = false;

  if (input.payment_method === "split") {
    is_explicit_payment =
      Boolean(input.cash_paid_raw?.trim()) || Boolean(input.click_paid_raw?.trim());
    cash_paid = Math.max(0, Math.round(parseNumericOrCalc(input.cash_paid_raw, 0)));
    click_paid = Math.max(0, Math.round(parseNumericOrCalc(input.click_paid_raw, 0)));
    amount_paid = cash_paid + click_paid;
    stored_method = click_paid > cash_paid ? "click" : "cash";
  } else {
    is_explicit_payment = input.amount_paid_raw.trim() !== "";
    const paidVal = !is_explicit_payment
      ? total_sale
      : Math.max(0, Math.round(parseNumericOrCalc(input.amount_paid_raw, 0)));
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
  const shortfall = remaining_debt;
  const overpaid = Math.max(0, amount_paid - total_sale);
  const covered_percent =
    total_sale <= 0
      ? 100
      : Math.min(100, Math.round((amount_paid / total_sale) * 100));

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
    shortfall,
    overpaid,
    covered_percent,
    is_explicit_payment,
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
  debtReduceReturns?: Array<{ total_return: number; refund_method?: string; deleted_at?: string | null }>;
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
  for (const r of params.debtReduceReturns ?? []) {
    if (r.deleted_at) continue;
    if (!r.refund_method || r.refund_method === "debt_reduce") {
      bal -= safeNumber(r.total_return, 0);
    }
  }
  return roundMoney(bal);
}
