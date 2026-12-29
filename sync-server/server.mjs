/**
 * SavdoPro Yagona Tarmoq Serveri (Node 24 Zero-Dependency Crash-Safe Sync Engine)
 * Ishchilarning oflayn/onlayn sotuvlarini yagona bazaga jamlaydi, qarz to'qnashuvisiz
 * hisob-kitob qiladi va Boshliq kompyuter paneliga hamda veb-ilova fayllariga xizmat ko'rsatadi.
 * Dasturchi: MuzaffarZed
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.SAVDOPRO_PORT || 8787);
const HOST = process.env.SAVDOPRO_HOST || "0.0.0.0";
const DATA_DIR = path.resolve(process.env.SAVDOPRO_DATA_DIR || path.join(__dirname, "data"));
const STATIC_DIR = path.resolve(
  process.env.SAVDOPRO_STATIC_DIR || path.join(__dirname, "..", "dist", "client")
);
const DEFAULT_NETWORK_CODE = (process.env.SAVDOPRO_NETWORK_CODE || "savdopro-2026").trim();

fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, "network-db.json");
const EVENTS_LOG_PATH = path.join(DATA_DIR, "events.ndjson");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".apk": "application/vnd.android.package-archive",
};

function createEmptyDb() {
  return {
    version: 2,
    networkCode: DEFAULT_NETWORK_CODE,
    createdAt: new Date().toISOString(),
    workers: {}, // workerId -> worker record
    products: {}, // id -> product
    customers: {}, // id -> customer
    sales: {}, // idempotency_key (or id) -> sale
    payments: {}, // idempotency_key (or id) -> payment (debt-only or linked)
    expenses: {}, // idempotency_key (or id) -> expense
    returns: {}, // idempotency_key (or id) -> return
    cash_handovers: {}, // idempotency_key (or id) -> handover
  };
}

function loadDb() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      const init = createEmptyDb();
      persistDbSync(init);
      return init;
    }
    const raw = fs.readFileSync(DB_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      ...createEmptyDb(),
      ...parsed,
      networkCode: parsed.networkCode || DEFAULT_NETWORK_CODE,
    };
  } catch (err) {
    console.error("Failed to read network-db.json cleanly:", err.message);
    return createEmptyDb();
  }
}

function persistDbSync(state) {
  const tmpPath = `${DB_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state), "utf-8");
  fs.renameSync(tmpPath, DB_PATH);
}

function readTunnelUrl() {
  try {
    const p = path.join(DATA_DIR, "tunnel-url.txt");
    if (fs.existsSync(p)) {
      const url = fs.readFileSync(p, "utf-8").trim();
      if (url.startsWith("https://")) return url;
    }
  } catch {
    // ignore
  }
  return null;
}

let db = loadDb();
let writeQueue = Promise.resolve();
const startedAt = Date.now();

function runLockedMutation(fn) {
  const job = writeQueue.then(async () => {
    const result = await fn(db);
    persistDbSync(db);
    return result;
  });
  writeQueue = job.catch(() => {});
  return job;
}

function safeEqualCode(a, b) {
  const bufA = Buffer.from(String(a || "").trim(), "utf-8");
  const bufB = Buffer.from(String(b || "").trim(), "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function roundMoney(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function roundQty(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
}

const BUSINESS_DAY_CUTOFF_HOUR = 2;

function normalizeDatePrefix(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr).slice(0, 10);
  d.setHours(d.getHours() - BUSINESS_DAY_CUTOFF_HOUR);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const iface of Object.values(nets)) {
    for (const cfg of iface || []) {
      if (cfg.family === "IPv4" && !cfg.internal) {
        urls.push(`http://${cfg.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function computeCanonicalCustomerBalances(state) {
  const map = new Map();
  for (const cust of Object.values(state.customers)) {
    if (!cust || cust.deleted_at) continue;
    map.set(cust.id, {
      ...cust,
      balance: roundMoney(cust.opening_balance || 0),
      totalPurchased: 0,
      totalPaid: 0,
      visitsCount: 0,
      visitedByWorkers: [],
    });
  }

  const visitedSetByCust = new Map();

  for (const sale of Object.values(state.sales)) {
    if (!sale || sale.status === "rolled_back" || !sale.customer_id) continue;
    let c = map.get(sale.customer_id);
    if (!c) {
      c = {
        id: sale.customer_id,
        name: sale.customer_name || "Mijoz",
        phone: null,
        address: null,
        opening_balance: 0,
        credit_limit: 0,
        pinned: false,
        balance: 0,
        totalPurchased: 0,
        totalPaid: 0,
        visitsCount: 0,
        visitedByWorkers: [],
        created_at: sale.created_at,
        deleted_at: null,
      };
      map.set(c.id, c);
    }
    const saleTotal = roundMoney(sale.total_sale);
    const salePaid = roundMoney(sale.amount_paid);
    c.balance = roundMoney(c.balance + (saleTotal - salePaid));
    c.totalPurchased = roundMoney(c.totalPurchased + saleTotal);
    c.totalPaid = roundMoney(c.totalPaid + salePaid);
    c.visitsCount += 1;
    const wName = sale.worker_name || sale.cashier_name || sale.worker_id || "Ishchi";
    if (!visitedSetByCust.has(c.id)) visitedSetByCust.set(c.id, new Set());
    visitedSetByCust.get(c.id).add(wName);
  }

  for (const pay of Object.values(state.payments)) {
    if (!pay || pay.deleted_at || pay.sale_id || !pay.customer_id) continue;
    const c = map.get(pay.customer_id);
    if (!c) continue;
    const amt = roundMoney(pay.amount);
    c.balance = roundMoney(c.balance - amt);
    c.totalPaid = roundMoney(c.totalPaid + amt);
  }

  for (const ret of Object.values(state.returns || {})) {
    if (!ret || ret.deleted_at || ret.refund_method !== "debt_reduce" || !ret.customer_id) continue;
    const c = map.get(ret.customer_id);
    if (!c) continue;
    c.balance = roundMoney(c.balance - roundMoney(ret.total_return));
  }

  for (const [cid, set] of visitedSetByCust.entries()) {
    const c = map.get(cid);
    if (c) c.visitedByWorkers = Array.from(set);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return String(a.name || "").localeCompare(String(b.name || ""), "uz", { numeric: true });
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Network-Code, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const MAX_BYTES = 16 * 1024 * 1024; // 16 MB max batch
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        reject(new Error("Payload too large (>16 MB)"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const str = Buffer.concat(chunks).toString("utf-8");
        resolve(str ? JSON.parse(str) : {});
      } catch (e) {
        reject(new Error("Noto'g'ri JSON so'rov"));
      }
    });
    req.on("error", reject);
  });
}

function extractNetworkCode(req, urlObj, body) {
  return (
    req.headers["x-network-code"] ||
    body?.networkCode ||
    urlObj.searchParams.get("code") ||
    ""
  );
}

function serveStaticFile(req, res, urlPath) {
  if (!fs.existsSync(STATIC_DIR)) {
    sendJson(res, 200, {
      ok: true,
      service: "SavdoPro Sync Server",
      message: "API ishlamoqda. Veb panel uchun npm run build bajaring.",
      lanUrls: getLanAddresses(),
    });
    return;
  }

  let rel = decodeURIComponent(urlPath.split("?")[0]).replace(/^\/+/, "");
  if (rel.startsWith("savdopro/")) rel = rel.slice("savdopro/".length);
  if (!rel) rel = "index.html";

  const candidate = path.resolve(STATIC_DIR, rel);
  if (!candidate.startsWith(STATIC_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  let target = candidate;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(STATIC_DIR, "index.html");
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_MAP[ext] || "application/octet-stream",
    "Cache-Control": target.endsWith("index.html") || target.endsWith("ota-manifest.json") || target.endsWith("version.json")
      ? "no-store"
      : "public, max-age=3600",
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, X-Network-Code, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
    });
    res.end();
    return;
  }

  if (reqUrl.pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      service: "savdopro-sync",
      version: "2.6.6",
      workersCount: Object.keys(db.workers).length,
      salesCount: Object.values(db.sales).filter((s) => s.status !== "rolled_back").length,
      customersCount: Object.values(db.customers).filter((c) => !c.deleted_at).length,
      productsCount: Object.values(db.products).filter((p) => !p.deleted_at).length,
      tunnelUrl: readTunnelUrl(),
      lanUrls: getLanAddresses(),
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      serverTime: new Date().toISOString(),
    });
    return;
  }

  if (reqUrl.pathname === "/api/sync/register" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const code = extractNetworkCode(req, reqUrl, body);
      if (!safeEqualCode(code, db.networkCode)) {
        sendJson(res, 401, { error: "Tarmoq paroli (kod) noto'g'ri!" });
        return;
      }

      const w = body.worker || {};
      if (!w.workerId || !w.workerName) {
        sendJson(res, 400, { error: "workerId va workerName majburiy" });
        return;
      }

      const result = await runLockedMutation((state) => {
        const now = new Date().toISOString();
        state.workers[w.workerId] = {
          ...(state.workers[w.workerId] || {}),
          workerId: String(w.workerId),
          workerName: String(w.workerName).trim(),
          workerRole: w.workerRole === "boss" ? "boss" : "worker",
          branchLabel: String(w.branchLabel || "Asosiy").trim(),
          deviceId: String(w.deviceId || w.workerId),
          appVersion: String(w.appVersion || "2.5.0"),
          pendingCount: Number(w.pendingCount || 0),
          lastSeenAt: now,
        };
        return state.workers[w.workerId];
      });

      sendJson(res, 200, {
        ok: true,
        worker: result,
        lanUrls: getLanAddresses(),
        serverTime: new Date().toISOString(),
      });
    } catch (e) {
      sendJson(res, 400, { error: e.message || "Register failed" });
    }
    return;
  }

  if (reqUrl.pathname === "/api/sync/push" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const code = extractNetworkCode(req, reqUrl, body);
      if (!safeEqualCode(code, db.networkCode)) {
        sendJson(res, 401, { error: "Tarmoq paroli (kod) noto'g'ri!" });
        return;
      }

      const worker = body.worker || {};
      const workerId = String(worker.workerId || "local-owner");
      const workerName = String(worker.workerName || "Ishchi").trim();
      const now = new Date().toISOString();

      const resData = await runLockedMutation((state) => {
        state.workers[workerId] = {
          ...(state.workers[workerId] || {}),
          workerId,
          workerName,
          workerRole: worker.workerRole === "boss" ? "boss" : "worker",
          branchLabel: String(worker.branchLabel || "Asosiy").trim(),
          deviceId: String(worker.deviceId || workerId),
          appVersion: String(worker.appVersion || "2.5.0"),
          pendingCount: Number(worker.pendingCount || 0),
          lastSeenAt: now,
          lastSyncPushAt: now,
        };

        const acceptedProducts = [];
        for (const p of Array.isArray(body.products) ? body.products : []) {
          if (!p || !p.id) continue;
          const prev = state.products[p.id];
          if (!prev || p.deleted_at || !prev.updated_at || (p.updated_at && p.updated_at >= prev.updated_at)) {
            state.products[p.id] = {
              ...prev,
              ...p,
              updated_at: p.updated_at || p.created_at || now,
            };
          }
          acceptedProducts.push(p.id);
        }

        const acceptedCustomers = [];
        for (const c of Array.isArray(body.customers) ? body.customers : []) {
          if (!c || !c.id) continue;
          const prev = state.customers[c.id];
          if (!prev) {
            state.customers[c.id] = { ...c, synced_at: now };
          } else {
            // Merge profile fields cleanly without blindly clobbering balance;
            // canonical balance is derived from event logs on overview!
            state.customers[c.id] = {
              ...prev,
              name: c.name || prev.name,
              phone: c.phone ?? prev.phone,
              address: c.address ?? prev.address,
              latitude: c.latitude !== undefined && c.latitude !== null ? c.latitude : prev.latitude,
              longitude: c.longitude !== undefined && c.longitude !== null ? c.longitude : prev.longitude,
              image_url: c.image_url !== undefined && c.image_url !== null ? c.image_url : prev.image_url,
              credit_limit: c.credit_limit !== undefined ? c.credit_limit : prev.credit_limit,
              debt_promise_date: c.debt_promise_date !== undefined ? c.debt_promise_date : prev.debt_promise_date,
              debt_promise_note: c.debt_promise_note !== undefined ? c.debt_promise_note : prev.debt_promise_note,
              pinned: c.pinned !== undefined ? c.pinned : prev.pinned,
              updated_at: c.updated_at ?? now,
              deleted_at: c.deleted_at ?? prev.deleted_at,
              opening_balance: prev.opening_balance ?? c.opening_balance ?? 0,
              synced_at: now,
            };
          }
          acceptedCustomers.push(c.id);
        }

        const acceptedSales = [];
        const newEventLines = [];
        for (const s of Array.isArray(body.sales) ? body.sales : []) {
          if (!s || !s.id) continue;
          const key = s.idempotency_key || s.id;
          const prev = state.sales[key];
          if (!prev) {
            state.sales[key] = {
              ...s,
              idempotency_key: key,
              worker_id: s.worker_id || s.created_by || workerId,
              worker_name: s.cashier_name || workerName,
              device_id: s.device_id || worker.deviceId || null,
              synced_at: now,
            };
            newEventLines.push(JSON.stringify({ type: "sale", key, workerId, at: now }));
          } else {
            state.sales[key] = {
              ...prev,
              ...s,
              idempotency_key: key,
              worker_id: s.worker_id || prev.worker_id || workerId,
              worker_name: s.cashier_name || prev.worker_name || workerName,
              synced_at: now,
            };
            if (s.status === "rolled_back" && prev.status !== "rolled_back") {
              newEventLines.push(JSON.stringify({ type: "sale_rollback", key, workerId, at: now }));
            }
          }
          acceptedSales.push(key);
        }

        const acceptedPayments = [];
        for (const p of Array.isArray(body.payments) ? body.payments : []) {
          if (!p || !p.id) continue;
          const key = p.idempotency_key || p.id;
          const prevPay = state.payments[key];
          state.payments[key] = {
            ...(prevPay || {}),
            ...p,
            idempotency_key: key,
            worker_id: p.worker_id || p.created_by || prevPay?.worker_id || workerId,
            worker_name: p.worker_name || prevPay?.worker_name || workerName,
            device_id: p.device_id || prevPay?.device_id || worker.deviceId || null,
            deleted_at: p.deleted_at ?? null,
            synced_at: now,
          };
          if (!prevPay) {
            newEventLines.push(JSON.stringify({ type: "payment", key, workerId, at: now }));
          }
          acceptedPayments.push(key);
        }

        if (!state.expenses) state.expenses = {};
        for (const exp of Array.isArray(body.expenses) ? body.expenses : []) {
          if (!exp || !exp.id) continue;
          const key = exp.idempotency_key || exp.id;
          const prevExp = state.expenses[key];
          state.expenses[key] = {
            ...(prevExp || {}),
            ...exp,
            idempotency_key: key,
            worker_id: exp.worker_id || prevExp?.worker_id || workerId,
            worker_name: exp.worker_name || prevExp?.worker_name || workerName,
            deleted_at: exp.deleted_at ?? prevExp?.deleted_at ?? null,
            synced_at: now,
          };
        }

        if (!state.returns) state.returns = {};
        for (const ret of Array.isArray(body.returns) ? body.returns : []) {
          if (!ret || !ret.id) continue;
          const key = ret.idempotency_key || ret.id;
          const prevRet = state.returns[key];
          state.returns[key] = {
            ...(prevRet || {}),
            ...ret,
            idempotency_key: key,
            worker_id: ret.worker_id || prevRet?.worker_id || workerId,
            worker_name: ret.worker_name || prevRet?.worker_name || workerName,
            deleted_at: ret.deleted_at ?? prevRet?.deleted_at ?? null,
            synced_at: now,
          };
        }

        if (!state.cash_handovers) state.cash_handovers = {};
        for (const hand of Array.isArray(body.cashHandovers) ? body.cashHandovers : []) {
          if (!hand || !hand.id) continue;
          const key = hand.idempotency_key || hand.id;
          const prevHand = state.cash_handovers[key];
          state.cash_handovers[key] = {
            ...(prevHand || {}),
            ...hand,
            idempotency_key: key,
            deleted_at: hand.deleted_at ?? prevHand?.deleted_at ?? null,
            synced_at: now,
          };
        }

        if (newEventLines.length > 0) {
          fs.appendFileSync(EVENTS_LOG_PATH, newEventLines.join("\n") + "\n", "utf-8");
        }

        return {
          acceptedProducts,
          acceptedCustomers,
          acceptedSales,
          acceptedPayments,
          serverTime: now,
        };
      });

      sendJson(res, 200, { ok: true, ...resData });
    } catch (e) {
      sendJson(res, 400, { error: e.message || "Push xatosi" });
    }
    return;
  }

  if (reqUrl.pathname === "/api/sync/overview" && req.method === "GET") {
    const code = extractNetworkCode(req, reqUrl);
    if (!safeEqualCode(code, db.networkCode)) {
      sendJson(res, 401, { error: "Tarmoq paroli (kod) noto'g'ri!" });
      return;
    }

    const filterDate = reqUrl.searchParams.get("date") || ""; // YYYY-MM-DD or "" / "all"
    const filterWorker = reqUrl.searchParams.get("workerId") || "all";

    const customers = computeCanonicalCustomerBalances(db);
    const custNameMap = new Map(customers.map((c) => [c.id, c.name]));

    const allCompletedSales = Object.values(db.sales)
      .filter((s) => s && s.status !== "rolled_back" && !s.deleted_at)
      .map((s) => ({
        ...s,
        worker_id: s.worker_id || s.created_by || "local-owner",
        worker_name: s.worker_name || s.cashier_name || "Ishchi",
        customer_name: custNameMap.get(s.customer_id) || s.customer_name || "Mijoz",
      }))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    const allPayments = Object.values(db.payments)
      .filter((p) => p && !p.deleted_at)
      .map((p) => ({
        ...p,
        worker_id: p.worker_id || p.created_by || "local-owner",
        worker_name: p.worker_name || "Ishchi",
        customer_name: custNameMap.get(p.customer_id) || p.customer_name || "Mijoz",
      }))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    const dateSales =
      filterDate && filterDate !== "all"
        ? allCompletedSales.filter((s) => normalizeDatePrefix(s.created_at) === filterDate)
        : allCompletedSales;

    const datePayments =
      filterDate && filterDate !== "all"
        ? allPayments.filter((p) => normalizeDatePrefix(p.created_at) === filterDate)
        : allPayments;

    // Aggregate per-worker stats across BOTH registered workers and historical sale owners
    const workerMap = new Map();
    for (const w of Object.values(db.workers)) {
      workerMap.set(w.workerId, {
        ...w,
        salesCount: 0,
        totalSales: 0,
        cashPaid: 0,
        clickPaid: 0,
        totalDebt: 0,
        oldDebtCollected: 0,
        customersVisited: new Set(),
        allTimeSalesCount: 0,
        allTimeTotal: 0,
      });
    }

    const ensureWorkerStat = (wId, wName) => {
      if (!workerMap.has(wId)) {
        workerMap.set(wId, {
          workerId: wId,
          workerName: wName || wId,
          workerRole: "worker",
          branchLabel: "—",
          deviceId: wId,
          appVersion: "—",
          lastSeenAt: null,
          pendingCount: 0,
          salesCount: 0,
          totalSales: 0,
          cashPaid: 0,
          clickPaid: 0,
          totalDebt: 0,
          oldDebtCollected: 0,
          customersVisited: new Set(),
          allTimeSalesCount: 0,
          allTimeTotal: 0,
        });
      }
      return workerMap.get(wId);
    };

    for (const s of allCompletedSales) {
      const st = ensureWorkerStat(s.worker_id, s.worker_name);
      st.allTimeSalesCount += 1;
      st.allTimeTotal = roundMoney(st.allTimeTotal + Number(s.total_sale || 0));
    }

    for (const s of dateSales) {
      const st = ensureWorkerStat(s.worker_id, s.worker_name);
      st.salesCount += 1;
      st.totalSales = roundMoney(st.totalSales + Number(s.total_sale || 0));
      st.totalDebt = roundMoney(st.totalDebt + Number(s.remaining_debt || 0));
      if (s.customer_id) st.customersVisited.add(s.customer_id);
    }

    for (const p of datePayments) {
      const st = ensureWorkerStat(p.worker_id, p.worker_name);
      const amt = Number(p.amount || 0);
      if (p.method === "click") st.clickPaid = roundMoney(st.clickPaid + amt);
      else st.cashPaid = roundMoney(st.cashPaid + amt);
      if (!p.sale_id) {
        st.oldDebtCollected = roundMoney(st.oldDebtCollected + amt);
      }
      if (p.customer_id) st.customersVisited.add(p.customer_id);
    }

    const workersSummary = Array.from(workerMap.values())
      .map((w) => ({
        ...w,
        customersVisited: w.customersVisited.size,
      }))
      .sort((a, b) => b.totalSales - a.totalSales || String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || "")));

    const scopedSales =
      filterWorker === "all"
        ? dateSales
        : dateSales.filter((s) => s.worker_id === filterWorker);

    const scopedPayments =
      filterWorker === "all"
        ? datePayments
        : datePayments.filter((p) => p.worker_id === filterWorker);

    // Hourly chart
    const hourly = Array.from({ length: 24 }, (_, hour) => ({
      hour: `${String(hour).padStart(2, "0")}:00`,
      total: 0,
      count: 0,
    }));
    for (const s of scopedSales) {
      const h = new Date(s.created_at).getHours();
      if (hourly[h]) {
        hourly[h].total = roundMoney(hourly[h].total + Number(s.total_sale || 0));
        hourly[h].count += 1;
      }
    }

    // Product totals in scope
    const prodAgg = new Map();
    for (const s of scopedSales) {
      for (const it of s.items || []) {
        const key = it.product_name || it.product_id;
        const cur = prodAgg.get(key) || { name: key, unit: it.unit || "dona", qty: 0, sum: 0 };
        cur.qty = roundQty(cur.qty + Number(it.quantity || 0));
        cur.sum = roundMoney(cur.sum + Number(it.total_price || 0));
        prodAgg.set(key, cur);
      }
    }

    const productsList = Object.values(db.products)
      .filter((p) => p && !p.deleted_at)
      .sort((a, b) => (a.sort_order ?? 999999) - (b.sort_order ?? 999999));

    const deletedProductIds = Object.values(db.products)
      .filter((p) => p && p.deleted_at)
      .map((p) => p.id);
    const deletedCustomerIds = Object.values(db.customers)
      .filter((c) => c && c.deleted_at)
      .map((c) => c.id);
    const rolledBackSaleIds = Object.values(db.sales)
      .filter((s) => s && (s.status === "rolled_back" || s.deleted_at))
      .map((s) => s.id);
    const deletedPaymentIds = Object.values(db.payments)
      .filter((p) => p && p.deleted_at)
      .map((p) => p.id);
    const deletedExpenseIds = Object.values(db.expenses || {})
      .filter((e) => e && e.deleted_at)
      .map((e) => e.id);
    const deletedReturnIds = Object.values(db.returns || {})
      .filter((r) => r && r.deleted_at)
      .map((r) => r.id);
    const deletedHandoverIds = Object.values(db.cash_handovers || {})
      .filter((h) => h && h.deleted_at)
      .map((h) => h.id);

    const allExpenses = Object.values(db.expenses || {}).filter((e) => e && !e.deleted_at);
    const allReturns = Object.values(db.returns || {}).filter((r) => r && !r.deleted_at);
    const allHandovers = Object.values(db.cash_handovers || {}).filter((h) => h && !h.deleted_at);

    const dateExp =
      filterDate && filterDate !== "all"
        ? allExpenses.filter((e) => normalizeDatePrefix(e.created_at) === filterDate)
        : allExpenses;
    const dateRet =
      filterDate && filterDate !== "all"
        ? allReturns.filter((r) => normalizeDatePrefix(r.created_at) === filterDate)
        : allReturns;
    const dateHand =
      filterDate && filterDate !== "all"
        ? allHandovers.filter((h) => normalizeDatePrefix(h.created_at) === filterDate)
        : allHandovers;

    const scopedExpenses = filterWorker === "all" ? dateExp : dateExp.filter((e) => e.worker_id === filterWorker);
    const scopedReturns = filterWorker === "all" ? dateRet : dateRet.filter((r) => r.worker_id === filterWorker);
    const scopedHandovers = filterWorker === "all" ? dateHand : dateHand.filter((h) => h.worker_id === filterWorker);

    sendJson(res, 200, {
      ok: true,
      serverTime: new Date().toISOString(),
      filterDate: filterDate || "all",
      filterWorker,
      lanUrls: getLanAddresses(),
      workers: workersSummary,
      sales: scopedSales,
      payments: scopedPayments,
      expenses: scopedExpenses,
      returns: scopedReturns,
      cashHandovers: scopedHandovers,
      customers,
      products: productsList,
      deletedProductIds,
      deletedCustomerIds,
      rolledBackSaleIds,
      deletedPaymentIds,
      deletedExpenseIds,
      deletedReturnIds,
      deletedHandoverIds,
      productSummary: Array.from(prodAgg.values()).sort((a, b) => b.sum - a.sum),
      hourlyChart: hourly,
    });
    return;
  }

  if (reqUrl.pathname === "/api/sync/catalog" && req.method === "GET") {
    const code = extractNetworkCode(req, reqUrl);
    if (!safeEqualCode(code, db.networkCode)) {
      sendJson(res, 401, { error: "Tarmoq paroli (kod) noto'g'ri!" });
      return;
    }

    const customers = computeCanonicalCustomerBalances(db);
    const products = Object.values(db.products)
      .filter((p) => p && !p.deleted_at)
      .sort((a, b) => (a.sort_order ?? 999999) - (b.sort_order ?? 999999));
    const deletedProductIds = Object.values(db.products)
      .filter((p) => p && p.deleted_at)
      .map((p) => p.id);
    const deletedCustomerIds = Object.values(db.customers)
      .filter((c) => c && c.deleted_at)
      .map((c) => c.id);

    sendJson(res, 200, {
      ok: true,
      serverTime: new Date().toISOString(),
      customers,
      products,
      deletedProductIds,
      deletedCustomerIds,
    });
    return;
  }

  if (reqUrl.pathname === "/api/sync/update-code" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const currentCode = extractNetworkCode(req, reqUrl, body);
      if (!safeEqualCode(currentCode, db.networkCode)) {
        sendJson(res, 401, { error: "Amaldagi tarmoq paroli noto'g'ri!" });
        return;
      }
      const nextCode = String(body.nextCode || "").trim();
      if (nextCode.length < 4) {
        sendJson(res, 400, { error: "Yangi parol kamida 4 belgidan iborat bo'lsin" });
        return;
      }
      await runLockedMutation((state) => {
        state.networkCode = nextCode;
      });
      sendJson(res, 200, { ok: true, message: "Tarmoq paroli yangilandi" });
    } catch (e) {
      sendJson(res, 400, { error: e.message || "Update failed" });
    }
    return;
  }

  serveStaticFile(req, res, reqUrl.pathname);
});

export function startSyncServer() {
  return new Promise((resolve, reject) => {
    server.once("error", (err) => {
      if (err && err.code === "EADDRINUSE") {
        console.error(`\n⚠️ Port ${PORT} allaqachon band! SavdoPro serveri orqa fonda ishlayotgan bo'lishi mumkin: http://localhost:${PORT}/boss\n`);
      }
      reject(err);
    });
    server.listen(PORT, HOST, () => {
      console.log(`\n🚀 SavdoPro Yagona Tarmoq Serveri ishga tushdi!`);
      console.log(`   Mahalliy Boshliq Paneli: http://localhost:${PORT}/boss`);
      for (const lan of getLanAddresses()) {
        console.log(`   Wi-Fi / Tarmoq manzili:  ${lan}`);
      }
      const tunnel = readTunnelUrl();
      if (tunnel) console.log(`   4G / Tashqi HTTPS manzil: ${tunnel}`);
      console.log(`   Ma'lumotlar bazasi:     ${DB_PATH}`);
      console.log(`   Tarmoq kodi:             ${db.networkCode}`);
      console.log(`   Dasturchi: MuzaffarZed\n`);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await startSyncServer();
}
