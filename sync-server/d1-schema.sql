-- SavdoPro Cloudflare D1 Schema (24/7 Serverless Sync Database)
-- Dasturchi: MuzaffarZed

CREATE TABLE IF NOT EXISTS sp_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO sp_meta (key, value) VALUES ('network_code', 'savdopro-2026');

CREATE TABLE IF NOT EXISTS sp_workers (
  worker_id TEXT PRIMARY KEY,
  worker_name TEXT NOT NULL,
  worker_role TEXT NOT NULL DEFAULT 'worker',
  branch_label TEXT DEFAULT 'Asosiy',
  device_id TEXT,
  app_version TEXT,
  pending_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sp_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  unit TEXT,
  sell_price REAL NOT NULL DEFAULT 0,
  cost_price REAL NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 1,
  in_chart INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS sp_customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  worker_name TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS sp_sales (
  idempotency_key TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  branch_id TEXT,
  warehouse_id TEXT,
  subtotal REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  total_sale REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  profit REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  remaining_debt REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cash_paid REAL NOT NULL DEFAULT 0,
  click_paid REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  device_id TEXT,
  note TEXT,
  items_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sp_payments (
  idempotency_key TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  sale_id TEXT,
  customer_id TEXT,
  customer_name TEXT,
  amount REAL NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'cash',
  note TEXT,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  device_id TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT NOT NULL
);
