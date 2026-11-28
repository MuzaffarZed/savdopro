/**
 * SavdoPro Cloudflare Worker + D1 24/7 Sync Server
 * Dasturchi: MuzaffarZed
 */

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface Env {
  DB: D1Database;
  SAVDOPRO_NETWORK_CODE?: string;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, X-Network-Code, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

async function verifyCode(env: Env, supplied: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT value FROM sp_meta WHERE key = 'network_code'").first<{ value: string }>();
  const expected = (env.SAVDOPRO_NETWORK_CODE || row?.value || "savdopro-2026").trim();
  return supplied.trim() === expected;
}

function roundMoney(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const url = new URL(request.url);
    const code = request.headers.get("x-network-code") || url.searchParams.get("code") || "";

    if (url.pathname === "/api/health") {
      const counts = await env.DB.prepare(
        "SELECT (SELECT COUNT(*) FROM sp_workers) AS w, (SELECT COUNT(*) FROM sp_sales WHERE status <> 'rolled_back') AS s"
      ).first<{ w: number; s: number }>();
      return json({ ok: true, service: "savdopro-cf-d1", workersCount: counts?.w ?? 0, salesCount: counts?.s ?? 0 });
    }

    if (url.pathname === "/api/sync/register" && request.method === "POST") {
      const body = (await request.json()) as { networkCode?: string; worker?: Record<string, unknown> };
      if (!(await verifyCode(env, code || String(body.networkCode || "")))) {
        return json({ error: "Tarmoq paroli noto'g'ri" }, 401);
      }
      const w = body.worker || {};
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO sp_workers (worker_id, worker_name, worker_role, branch_label, device_id, app_version, pending_count, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(worker_id) DO UPDATE SET
           worker_name=excluded.worker_name, worker_role=excluded.worker_role,
           branch_label=excluded.branch_label, device_id=excluded.device_id,
           app_version=excluded.app_version, pending_count=excluded.pending_count,
           last_seen_at=excluded.last_seen_at`
      )
        .bind(w.workerId, w.workerName, w.workerRole || "worker", w.branchLabel || "Asosiy", w.deviceId || "", w.appVersion || "2.5.0", Number(w.pendingCount || 0), now)
        .run();
      return json({ ok: true, serverTime: now });
    }

    if (url.pathname === "/api/sync/push" && request.method === "POST") {
      const body = (await request.json()) as Record<string, unknown>;
      if (!(await verifyCode(env, code || String(body.networkCode || "")))) {
        return json({ error: "Tarmoq paroli noto'g'ri" }, 401);
      }
      const now = new Date().toISOString();
      const worker = (body.worker as Record<string, unknown>) || {};
      const workerId = String(worker.workerId || "local-owner");
      const workerName = String(worker.workerName || "Ishchi");

      await env.DB.prepare(
        `INSERT INTO sp_workers (worker_id, worker_name, worker_role, branch_label, device_id, app_version, pending_count, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(worker_id) DO UPDATE SET
           worker_name=excluded.worker_name, worker_role=excluded.worker_role,
           branch_label=excluded.branch_label, device_id=excluded.device_id,
           app_version=excluded.app_version, pending_count=excluded.pending_count,
           last_seen_at=excluded.last_seen_at`
      )
        .bind(workerId, workerName, worker.workerRole || "worker", worker.branchLabel || "Asosiy", worker.deviceId || "", worker.appVersion || "2.5.0", Number(worker.pendingCount || 0), now)
        .run();

      for (const p of (Array.isArray(body.products) ? body.products : []) as Record<string, unknown>[]) {
        await env.DB.prepare(
          `INSERT INTO sp_products (id, name, category, unit, sell_price, cost_price, pinned, in_chart, sort_order, updated_at, deleted_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
           ON CONFLICT(id) DO UPDATE SET
             name=excluded.name, category=excluded.category, unit=excluded.unit,
             sell_price=excluded.sell_price, cost_price=excluded.cost_price,
             pinned=excluded.pinned, in_chart=excluded.in_chart,
             sort_order=excluded.sort_order, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at`
        )
          .bind(p.id, p.name, p.category ?? null, p.unit ?? null, Number(p.sell_price || 0), Number(p.cost_price || 0), p.pinned ? 1 : 0, p.in_chart === false ? 0 : 1, p.sort_order ?? null, p.updated_at || now, p.deleted_at ?? null)
          .run();
      }

      for (const c of (Array.isArray(body.customers) ? body.customers : []) as Record<string, unknown>[]) {
        await env.DB.prepare(
          `INSERT INTO sp_customers (id, name, phone, address, opening_balance, pinned, created_by, worker_name, created_at, deleted_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
           ON CONFLICT(id) DO UPDATE SET
             name=excluded.name, phone=COALESCE(excluded.phone, sp_customers.phone),
             address=COALESCE(excluded.address, sp_customers.address), pinned=excluded.pinned,
             deleted_at=COALESCE(excluded.deleted_at, sp_customers.deleted_at)`
        )
          .bind(c.id, c.name, c.phone ?? null, c.address ?? null, Number(c.opening_balance || 0), c.pinned ? 1 : 0, c.created_by ?? workerId, c.worker_name ?? workerName, c.created_at || now, c.deleted_at ?? null)
          .run();
      }

      const acceptedSales: string[] = [];
      for (const s of (Array.isArray(body.sales) ? body.sales : []) as Record<string, unknown>[]) {
        const key = String(s.idempotency_key || s.id);
        await env.DB.prepare(
          `INSERT INTO sp_sales (idempotency_key, id, customer_id, customer_name, branch_id, warehouse_id, subtotal, discount_amount, total_sale, total_cost, profit, amount_paid, remaining_debt, payment_method, cash_paid, click_paid, status, worker_id, worker_name, device_id, note, items_json, created_at, synced_at)
           VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24)
           ON CONFLICT(idempotency_key) DO UPDATE SET status=excluded.status, synced_at=excluded.synced_at`
        )
          .bind(key, s.id, s.customer_id ?? null, s.customer_name ?? null, s.branch_id ?? null, s.warehouse_id ?? null, roundMoney(s.subtotal), roundMoney(s.discount_amount), roundMoney(s.total_sale), roundMoney(s.total_cost), roundMoney(s.profit), roundMoney(s.amount_paid), roundMoney(s.remaining_debt), s.payment_method || "cash", roundMoney(s.cash_paid), roundMoney(s.click_paid), s.status || "completed", s.worker_id || workerId, s.cashier_name || workerName, s.device_id || null, s.note ?? null, JSON.stringify(s.items || []), s.created_at || now, now)
          .run();
        acceptedSales.push(key);
      }

      const acceptedPayments: string[] = [];
      for (const p of (Array.isArray(body.payments) ? body.payments : []) as Record<string, unknown>[]) {
        const key = String(p.idempotency_key || p.id);
        await env.DB.prepare(
          `INSERT OR IGNORE INTO sp_payments (idempotency_key, id, sale_id, customer_id, customer_name, amount, method, note, worker_id, worker_name, device_id, created_at, synced_at)
           VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)`
        )
          .bind(key, p.id, p.sale_id ?? null, p.customer_id ?? null, p.customer_name ?? null, roundMoney(p.amount), p.method || "cash", p.note ?? null, p.worker_id || workerId, p.worker_name || workerName, p.device_id || null, p.created_at || now, now)
          .run();
        acceptedPayments.push(key);
      }

      return json({ ok: true, acceptedSales, acceptedPayments, serverTime: now });
    }

    if (url.pathname === "/api/sync/overview" && request.method === "GET") {
      if (!(await verifyCode(env, code))) return json({ error: "Tarmoq paroli noto'g'ri" }, 401);
      const filterDate = url.searchParams.get("date") || "";
      const filterWorker = url.searchParams.get("workerId") || "all";

      const [workersRes, prodRes, custRes, salesRes, payRes] = await Promise.all([
        env.DB.prepare("SELECT * FROM sp_workers").all(),
        env.DB.prepare("SELECT * FROM sp_products WHERE deleted_at IS NULL ORDER BY COALESCE(sort_order, 999999) ASC").all(),
        env.DB.prepare("SELECT * FROM sp_customers WHERE deleted_at IS NULL").all(),
        env.DB.prepare("SELECT * FROM sp_sales WHERE status <> 'rolled_back' ORDER BY created_at DESC").all(),
        env.DB.prepare("SELECT * FROM sp_payments ORDER BY created_at DESC").all(),
      ]);

      const allSales = salesRes.results.map((s) => ({
        ...s,
        items: JSON.parse(String(s.items_json || "[]")),
      })) as Array<Record<string, unknown>>;
      const allPayments = payRes.results as Array<Record<string, unknown>>;

      const custBalMap = new Map<string, number>();
      const visitedByCust = new Map<string, Set<string>>();
      for (const c of custRes.results) {
        custBalMap.set(String(c.id), roundMoney(c.opening_balance));
      }
      for (const s of allSales) {
        const cid = String(s.customer_id || "");
        if (!cid) continue;
        custBalMap.set(cid, roundMoney((custBalMap.get(cid) ?? 0) + (roundMoney(s.total_sale) - roundMoney(s.amount_paid))));
        if (!visitedByCust.has(cid)) visitedByCust.set(cid, new Set());
        visitedByCust.get(cid)!.add(String(s.worker_name || s.worker_id || "Ishchi"));
      }
      for (const p of allPayments) {
        if (p.sale_id || !p.customer_id) continue;
        const cid = String(p.customer_id);
        custBalMap.set(cid, roundMoney((custBalMap.get(cid) ?? 0) - roundMoney(p.amount)));
      }

      const dateMatch = (iso: unknown) => !filterDate || filterDate === "all" || String(iso || "").slice(0, 10) === filterDate;
      const dateSales = allSales.filter((s) => dateMatch(s.created_at));
      const datePayments = allPayments.filter((p) => dateMatch(p.created_at));

      const wMap = new Map<string, Record<string, unknown>>();
      for (const w of workersRes.results) {
        wMap.set(String(w.worker_id), {
          workerId: w.worker_id,
          workerName: w.worker_name,
          workerRole: w.worker_role,
          branchLabel: w.branch_label,
          deviceId: w.device_id,
          appVersion: w.app_version,
          pendingCount: Number(w.pending_count || 0),
          lastSeenAt: w.last_seen_at,
          salesCount: 0,
          totalSales: 0,
          cashPaid: 0,
          clickPaid: 0,
          totalDebt: 0,
          oldDebtCollected: 0,
          _visited: new Set<string>(),
          allTimeSalesCount: 0,
          allTimeTotal: 0,
        });
      }
      const ensureW = (id: string, name: string) => {
        if (!wMap.has(id)) {
          wMap.set(id, {
            workerId: id, workerName: name, workerRole: "worker", branchLabel: "Asosiy",
            deviceId: id, appVersion: "2.5.1", pendingCount: 0, lastSeenAt: null,
            salesCount: 0, totalSales: 0, cashPaid: 0, clickPaid: 0, totalDebt: 0,
            oldDebtCollected: 0, _visited: new Set<string>(), allTimeSalesCount: 0, allTimeTotal: 0,
          });
        }
        return wMap.get(id)!;
      };

      for (const s of allSales) {
        const st = ensureW(String(s.worker_id || "local-owner"), String(s.worker_name || "Ishchi"));
        st.allTimeSalesCount = Number(st.allTimeSalesCount) + 1;
        st.allTimeTotal = roundMoney(Number(st.allTimeTotal) + roundMoney(s.total_sale));
      }
      for (const s of dateSales) {
        const st = ensureW(String(s.worker_id || "local-owner"), String(s.worker_name || "Ishchi"));
        st.salesCount = Number(st.salesCount) + 1;
        st.totalSales = roundMoney(Number(st.totalSales) + roundMoney(s.total_sale));
        st.totalDebt = roundMoney(Number(st.totalDebt) + roundMoney(s.remaining_debt));
        if (s.customer_id) (st._visited as Set<string>).add(String(s.customer_id));
      }
      for (const p of datePayments) {
        const st = ensureW(String(p.worker_id || "local-owner"), String(p.worker_name || "Ishchi"));
        const amt = roundMoney(p.amount);
        if (p.method === "click") st.clickPaid = roundMoney(Number(st.clickPaid) + amt);
        else st.cashPaid = roundMoney(Number(st.cashPaid) + amt);
        if (!p.sale_id) st.oldDebtCollected = roundMoney(Number(st.oldDebtCollected) + amt);
        if (p.customer_id) (st._visited as Set<string>).add(String(p.customer_id));
      }

      const workers = Array.from(wMap.values()).map(({ _visited, ...rest }) => ({
        ...rest,
        customersVisited: (_visited as Set<string>).size,
      }));
      const scopedSales = filterWorker === "all" ? dateSales : dateSales.filter((s) => s.worker_id === filterWorker);
      const scopedPayments = filterWorker === "all" ? datePayments : datePayments.filter((p) => p.worker_id === filterWorker);

      const hourlyChart = Array.from({ length: 24 }, (_, hour) => ({
        hour: `${String(hour).padStart(2, "0")}:00`,
        total: 0,
        count: 0,
      }));
      for (const s of scopedSales) {
        const h = new Date(String(s.created_at)).getUTCHours();
        if (hourlyChart[h]) {
          hourlyChart[h].total = roundMoney(hourlyChart[h].total + roundMoney(s.total_sale));
          hourlyChart[h].count += 1;
        }
      }

      return json({
        ok: true,
        serverTime: new Date().toISOString(),
        workers,
        products: prodRes.results.map((p) => ({ ...p, pinned: Boolean(p.pinned), in_chart: Boolean(p.in_chart) })),
        customers: custRes.results.map((c) => ({
          ...c,
          pinned: Boolean(c.pinned),
          balance: custBalMap.get(String(c.id)) ?? 0,
          visitedByWorkers: Array.from(visitedByCust.get(String(c.id)) ?? []),
        })),
        sales: scopedSales,
        payments: scopedPayments,
        hourlyChart,
      });
    }

    if (url.pathname === "/api/sync/catalog" && request.method === "GET") {
      if (!(await verifyCode(env, code))) return json({ error: "Tarmoq paroli noto'g'ri" }, 401);
      const [prodRes, custRes] = await Promise.all([
        env.DB.prepare("SELECT * FROM sp_products WHERE deleted_at IS NULL ORDER BY COALESCE(sort_order, 999999) ASC").all(),
        env.DB.prepare("SELECT * FROM sp_customers WHERE deleted_at IS NULL").all(),
      ]);
      return json({
        ok: true,
        serverTime: new Date().toISOString(),
        products: prodRes.results.map((p) => ({ ...p, pinned: Boolean(p.pinned), in_chart: Boolean(p.in_chart) })),
        customers: custRes.results.map((c) => ({ ...c, pinned: Boolean(c.pinned) })),
      });
    }

    return json({ error: "Endpoint topilmadi" }, 404);
  },
};
