import { supabase } from "@/integrations/supabase/client";
import { fetchAll } from "./fetch-all";
import { getProductUnit } from "./format";
import { safeNumber, roundMoney } from "./accounting";
import {
  ensureLocalDB,
  exportFullBackup,
  restoreFullBackup,
  setLocalMeta,
  type LocalBranch,
  type LocalWarehouse,
  type LocalProduct,
  type LocalBatch,
  type LocalPricelistOverride,
  type LocalCustomer,
  type LocalShift,
  type LocalSale,
  type LocalSaleItem,
  type LocalPayment,
  type LocalPurchase,
  type SavdoProBackupBundle,
} from "./local-db";

/**
 * Mavjud Supabase veb-saytdan (masalan 343 ta mijoz, mahsulotlar, narxlar, sotuvlar)
 * barcha ma'lumotlarni 1 marta telefonga (Mahalliy Mustaqil Baza) ko'chirib oladi.
 * Dasturchi: MuzaffarZed
 */
export async function importFromCloudToLocal(
  onProgress?: (msg: string) => void
): Promise<{
  branches: number;
  warehouses: number;
  products: number;
  customers: number;
  sales: number;
  payments: number;
}> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Serverdan ko'chirish uchun vaqtincha internet kerak");
  }

  onProgress?.("Avval joriy baza zaxirasi saqlanmoqda...");
  try {
    const preBackup = await exportFullBackup();
    await setLocalMeta("pre_cloud_import_backup", preBackup);
  } catch {}

  onProgress?.("Filiallar va skladlar yuklanmoqda...");
  const [branchesRaw, warehousesRaw, productsRaw, batchesRaw, settingsRaw, overridesRaw, customersRaw] =
    await Promise.all([
      fetchAll<Record<string, unknown>>(supabase.from("branches").select("*").is("deleted_at", null)),
      fetchAll<Record<string, unknown>>(supabase.from("warehouses").select("*").is("deleted_at", null)),
      fetchAll<Record<string, unknown>>(supabase.from("products").select("*").is("deleted_at", null)),
      fetchAll<Record<string, unknown>>(supabase.from("inventory_batches").select("*").gt("remaining", 0)),
      supabase.from("pricelist_settings").select("default_markup").eq("id", true).maybeSingle(),
      fetchAll<Record<string, unknown>>(supabase.from("pricelist_overrides").select("*")),
      fetchAll<Record<string, unknown>>(supabase.from("customers").select("*").is("deleted_at", null)),
    ]);

  onProgress?.("Smenalar, sotuvlar va to'lovlar yuklanmoqda...");
  const [shiftsRaw, salesRaw, saleItemsRaw, paymentsRaw, purchasesRaw] = await Promise.all([
    fetchAll<Record<string, unknown>>(supabase.from("shifts").select("*").order("opened_at", { ascending: false })),
    fetchAll<Record<string, unknown>>(supabase.from("sales").select("*").neq("status", "rolled_back").order("created_at", { ascending: false })),
    fetchAll<Record<string, unknown>>(supabase.from("sale_items").select("*")),
    fetchAll<Record<string, unknown>>(supabase.from("payments").select("*")),
    fetchAll<Record<string, unknown>>(supabase.from("purchases").select("*").order("created_at", { ascending: false })),
  ]);

  const defaultMarkup = safeNumber((settingsRaw.data as { default_markup?: number } | null)?.default_markup, 30);
  const now = new Date().toISOString();

  const branches: LocalBranch[] = branchesRaw.map((b) => ({
    id: String(b.id),
    name: String(b.name ?? "Filial"),
    address: b.address ? String(b.address) : null,
    created_at: String(b.created_at ?? now),
    deleted_at: null,
  }));

  const warehouses: LocalWarehouse[] = warehousesRaw.map((w) => ({
    id: String(w.id),
    name: String(w.name ?? "Sklad"),
    type: w.type === "main" ? "main" : "branch",
    branch_id: w.branch_id ? String(w.branch_id) : null,
    created_at: String(w.created_at ?? now),
    deleted_at: null,
  }));

  const batches: LocalBatch[] = batchesRaw.map((b) => ({
    id: String(b.id),
    product_id: String(b.product_id),
    warehouse_id: String(b.warehouse_id),
    quantity: safeNumber(b.quantity, 0),
    remaining: safeNumber(b.remaining, 0),
    cost_price: safeNumber(b.cost_price, 0),
    created_at: String(b.created_at ?? now),
  }));

  const ovMap = new Map<string, { price?: number; markup?: number }>();
  const overrides: LocalPricelistOverride[] = overridesRaw.map((o) => {
    const ov: LocalPricelistOverride = {
      product_id: String(o.product_id),
      price: o.price !== null && o.price !== undefined ? safeNumber(o.price) : undefined,
      markup: o.markup !== null && o.markup !== undefined ? safeNumber(o.markup) : undefined,
      updated_at: String(o.updated_at ?? now),
    };
    ovMap.set(ov.product_id, ov);
    return ov;
  });

  // Compute batch aggregates & sold counts per product
  const batchAgg = new Map<string, { qty: number; value: number }>();
  for (const b of batches) {
    const cur = batchAgg.get(b.product_id) ?? { qty: 0, value: 0 };
    cur.qty += b.remaining;
    cur.value += b.remaining * b.cost_price;
    batchAgg.set(b.product_id, cur);
  }

  const soldByProd = new Map<string, number>();
  const itemsBySale = new Map<string, Record<string, unknown>[]>();
  for (const it of saleItemsRaw) {
    const pid = String(it.product_id);
    const sid = String(it.sale_id);
    soldByProd.set(pid, (soldByProd.get(pid) ?? 0) + safeNumber(it.quantity, 0));
    const arr = itemsBySale.get(sid) ?? [];
    arr.push(it);
    itemsBySale.set(sid, arr);
  }

  const pNameMap = new Map(productsRaw.map((p) => [String(p.id), p]));
  const cNameMap = new Map(customersRaw.map((c) => [String(c.id), String(c.name ?? "—")]));
  const bNameMap = new Map(branches.map((b) => [b.id, b.name]));
  const wNameMap = new Map(warehouses.map((w) => [w.id, w.name]));

  const products: LocalProduct[] = productsRaw.map((p) => {
    const id = String(p.id);
    const name = String(p.name ?? "—");
    const cat = p.category ? String(p.category) : null;
    const agg = batchAgg.get(id);
    const avgCost = agg && agg.qty > 0 ? agg.value / agg.qty : 0;
    const ov = ovMap.get(id);
    const sellPrice =
      ov?.price !== undefined
        ? roundMoney(ov.price)
        : Math.round(avgCost * (1 + (ov?.markup ?? defaultMarkup) / 100));

    return {
      id,
      name,
      category: cat,
      barcode: null,
      unit: getProductUnit(name, cat),
      sell_price: sellPrice,
      cost_price: Math.round(avgCost),
      stock_qty: agg?.qty ?? 0,
      sold_qty: soldByProd.get(id) ?? 0,
      pinned: (soldByProd.get(id) ?? 0) > 0,
      in_chart: true,
      created_at: String(p.created_at ?? now),
      deleted_at: null,
    };
  });

  const customers: LocalCustomer[] = customersRaw.map((c) => ({
    id: String(c.id),
    name: String(c.name ?? "—"),
    phone: c.phone ? String(c.phone) : null,
    address: c.address ? String(c.address) : null,
    latitude: c.latitude !== null && c.latitude !== undefined ? Number(c.latitude) : null,
    longitude: c.longitude !== null && c.longitude !== undefined ? Number(c.longitude) : null,
    image_url: c.image_url ? String(c.image_url) : null,
    branch_id: c.branch_id ? String(c.branch_id) : null,
    balance: safeNumber(c.balance, 0),
    opening_balance: safeNumber(c.opening_balance ?? 0, 0),
    credit_limit: safeNumber(c.credit_limit ?? 0, 0),
    created_at: String(c.created_at ?? now),
    deleted_at: null,
  }));

  const shifts: LocalShift[] = shiftsRaw.map((sh) => ({
    id: String(sh.id),
    branch_id: sh.branch_id ? String(sh.branch_id) : null,
    warehouse_id: sh.warehouse_id ? String(sh.warehouse_id) : null,
    warehouse_name: sh.warehouse_id ? wNameMap.get(String(sh.warehouse_id)) ?? null : null,
    branch_name: sh.branch_id ? bNameMap.get(String(sh.branch_id)) ?? null : null,
    user_id: sh.user_id ? String(sh.user_id) : "local-owner",
    cashier_name: "Kassir",
    opening_cash: safeNumber(sh.opening_cash, 0),
    expected_cash: sh.expected_cash != null ? safeNumber(sh.expected_cash) : null,
    closing_cash: sh.closing_cash != null ? safeNumber(sh.closing_cash) : null,
    difference: sh.difference != null ? safeNumber(sh.difference) : null,
    total_sales: safeNumber(sh.total_sales, 0),
    total_cash: safeNumber(sh.total_cash, 0),
    total_click: safeNumber(sh.total_click, 0),
    total_debt: safeNumber(sh.total_debt, 0),
    sales_count: safeNumber(sh.sales_count, 0),
    note: sh.note ? String(sh.note) : null,
    status: sh.status === "closed" ? "closed" : "open",
    opened_at: String(sh.opened_at ?? now),
    closed_at: sh.closed_at ? String(sh.closed_at) : null,
  }));

  const payments: LocalPayment[] = paymentsRaw.map((p) => ({
    id: String(p.id),
    sale_id: p.sale_id ? String(p.sale_id) : null,
    customer_id: p.customer_id ? String(p.customer_id) : null,
    customer_name: p.customer_id ? cNameMap.get(String(p.customer_id)) ?? null : null,
    branch_id: null,
    shift_id: p.shift_id ? String(p.shift_id) : null,
    amount: safeNumber(p.amount, 0),
    method: p.method === "click" ? "click" : "cash",
    note: p.note ? String(p.note) : null,
    created_by: p.created_by ? String(p.created_by) : "local-owner",
    created_at: String(p.created_at ?? now),
    idempotency_key: `imp-pay-${p.id}`,
  }));

  const payBySale = new Map<string, { cash: number; click: number }>();
  for (const pay of payments) {
    if (!pay.sale_id) continue;
    const agg = payBySale.get(pay.sale_id) ?? { cash: 0, click: 0 };
    if (pay.method === "click") agg.click += pay.amount;
    else agg.cash += pay.amount;
    payBySale.set(pay.sale_id, agg);
  }

  const sales: LocalSale[] = salesRaw.map((s) => {
    const sid = String(s.id);
    const rawItems = itemsBySale.get(sid) ?? [];
    const items: LocalSaleItem[] = rawItems.map((it) => {
      const pr = pNameMap.get(String(it.product_id));
      const pName = pr ? String(pr.name ?? "—") : "—";
      const pCat = pr?.category ? String(pr.category) : null;
      const qty = safeNumber(it.quantity, 0);
      const totalCost = safeNumber(it.total_cost, 0);
      return {
        id: String(it.id),
        product_id: String(it.product_id),
        product_name: pName,
        category: pCat,
        unit: getProductUnit(pName, pCat),
        quantity: qty,
        sell_price: safeNumber(it.sell_price, 0),
        cost_price: qty > 0 ? roundMoney(totalCost / qty) : 0,
        total_price: safeNumber(it.total_price, 0),
        total_cost: totalCost,
      };
    });
    const payAgg = payBySale.get(sid);
    const amtPaid = safeNumber(s.amount_paid, 0);
    const method: "cash" | "click" | "split" =
      payAgg && payAgg.cash > 0 && payAgg.click > 0
        ? "split"
        : s.payment_method === "click"
          ? "click"
          : "cash";

    return {
      id: sid,
      branch_id: s.branch_id ? String(s.branch_id) : null,
      warehouse_id: s.warehouse_id ? String(s.warehouse_id) : null,
      customer_id: s.customer_id ? String(s.customer_id) : null,
      customer_name: s.customer_id ? cNameMap.get(String(s.customer_id)) ?? null : null,
      branch_name: s.branch_id ? bNameMap.get(String(s.branch_id)) ?? null : null,
      warehouse_name: s.warehouse_id ? wNameMap.get(String(s.warehouse_id)) ?? null : null,
      subtotal: safeNumber(s.total_sale, 0),
      discount_amount: 0,
      total_sale: safeNumber(s.total_sale, 0),
      total_cost: safeNumber(s.total_cost, 0),
      profit: safeNumber(s.profit, 0),
      amount_paid: amtPaid,
      remaining_debt: safeNumber(s.remaining_debt, 0),
      payment_method: method,
      cash_paid: payAgg ? payAgg.cash : method === "cash" ? amtPaid : 0,
      click_paid: payAgg ? payAgg.click : method === "click" ? amtPaid : 0,
      status: s.status === "rolled_back" ? "rolled_back" : "completed",
      created_by: s.created_by ? String(s.created_by) : "local-owner",
      cashier_name: "Kassir",
      shift_id: s.shift_id ? String(s.shift_id) : null,
      note: null,
      items,
      created_at: String(s.created_at ?? now),
      idempotency_key: `imp-sale-${sid}`,
    };
  });

  const purchases: LocalPurchase[] = purchasesRaw.map((pur) => {
    const pr = pNameMap.get(String(pur.product_id));
    return {
      id: String(pur.id),
      product_id: String(pur.product_id),
      product_name: pr ? String(pr.name ?? "—") : "—",
      product_category: pr?.category ? String(pr.category) : null,
      warehouse_id: String(pur.warehouse_id),
      warehouse_name: wNameMap.get(String(pur.warehouse_id)) ?? "—",
      batch_id: `imp-pur-${pur.id}`,
      quantity: safeNumber(pur.quantity, 0),
      cost_price: safeNumber(pur.cost_price, 0),
      total_cost: safeNumber(pur.total_cost, 0),
      note: pur.note ? String(pur.note) : null,
      created_by: pur.created_by ? String(pur.created_by) : "local-owner",
      created_at: String(pur.created_at ?? now),
    };
  });

  onProgress?.("Mahalliy mustaqil bazaga yozilmoqda...");
  await ensureLocalDB();
  const bundle: SavdoProBackupBundle = {
    version: "savdopro-local-backup-v1",
    exported_at: now,
    author: "MuzaffarZed",
    data: {
      meta: [
        { key: "default_markup", value: defaultMarkup },
        { key: "cloud_imported_at", value: now },
      ],
      branches,
      warehouses,
      products,
      batches,
      overrides,
      customers,
      shifts,
      sales,
      payments,
      purchases,
      transfers: [],
      damages: [],
      customer_prices: [],
    },
  };

  await restoreFullBackup(bundle, "merge");
  await setLocalMeta("cloud_imported_at", now);

  return {
    branches: branches.length,
    warehouses: warehouses.length,
    products: products.length,
    customers: customers.length,
    sales: sales.length,
    payments: payments.length,
  };
}
