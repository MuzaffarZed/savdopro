-- ==============================================================================
-- SavdoPro TO'LIQ BULUT O'RNATISH SKRIPTI (Barcha jadvallar + RPC + Telegram + Media/GPS)
-- Supabase SQL Editor (https://supabase.com/dashboard/project/sfxmpcdoqhqewjxprjxb/sql/new)
-- ga 1 MARTA tashlab RUN bosing — shundan so'ng telefoningizdagi barcha navbatlar,
-- rasm/GPS va veb-kirish paroli darhol ishga tushadi!
-- Dasturchi: MuzaffarZed
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.sp_networks (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'SavdoPro Tarmoq',
  admin_pin_hash TEXT,
  display_pin TEXT,
  owner_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.sp_networks
  ADD COLUMN IF NOT EXISTS admin_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS display_pin TEXT,
  ADD COLUMN IF NOT EXISTS owner_name TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.sp_admin_settings (
  id TEXT PRIMARY KEY,
  master_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sp_auth_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  network_code TEXT NOT NULL,
  actor_name TEXT,
  actor_role TEXT,
  device_id TEXT,
  entered_pin TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sp_auth_logs_code ON public.sp_auth_logs (network_code, created_at DESC);
ALTER TABLE public.sp_admin_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_auth_logs ENABLE ROW LEVEL SECURITY;

INSERT INTO public.sp_networks (code, title)
VALUES ('savdopro-2026', 'SavdoPro Asosiy Tarmoq')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.sp_sync_workers (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  worker_role TEXT NOT NULL DEFAULT 'worker',
  branch_label TEXT DEFAULT 'Asosiy',
  device_id TEXT,
  app_version TEXT,
  pending_count INT NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, worker_id)
);

CREATE TABLE IF NOT EXISTS public.sp_sync_products (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  unit TEXT,
  sell_price NUMERIC NOT NULL DEFAULT 0,
  cost_price NUMERIC NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT true,
  in_chart BOOLEAN NOT NULL DEFAULT true,
  sort_order INT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (network_code, id)
);

CREATE TABLE IF NOT EXISTS public.sp_sync_customers (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  image_url TEXT,
  credit_limit NUMERIC NOT NULL DEFAULT 0,
  opening_balance NUMERIC NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  worker_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (network_code, id)
);

ALTER TABLE public.sp_sync_products
  ADD COLUMN IF NOT EXISTS price_updated_at TIMESTAMPTZ;

ALTER TABLE public.sp_sync_customers
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS debt_promise_date TEXT,
  ADD COLUMN IF NOT EXISTS debt_promise_note TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.sp_sync_sales (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  id TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  branch_id TEXT,
  warehouse_id TEXT,
  subtotal NUMERIC NOT NULL DEFAULT 0,
  discount_amount NUMERIC NOT NULL DEFAULT 0,
  total_sale NUMERIC NOT NULL DEFAULT 0,
  total_cost NUMERIC NOT NULL DEFAULT 0,
  profit NUMERIC NOT NULL DEFAULT 0,
  amount_paid NUMERIC NOT NULL DEFAULT 0,
  remaining_debt NUMERIC NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cash_paid NUMERIC NOT NULL DEFAULT 0,
  click_paid NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  device_id TEXT,
  note TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sp_sync_sales_created ON public.sp_sync_sales (network_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sp_sync_sales_worker ON public.sp_sync_sales (network_code, worker_id);

CREATE TABLE IF NOT EXISTS public.sp_sync_payments (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  id TEXT NOT NULL,
  sale_id TEXT,
  customer_id TEXT,
  customer_name TEXT,
  amount NUMERIC NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'cash',
  note TEXT,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  device_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (network_code, idempotency_key)
);

ALTER TABLE public.sp_sync_payments ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_sp_sync_payments_created ON public.sp_sync_payments (network_code, created_at DESC);

ALTER TABLE public.sp_networks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_payments ENABLE ROW LEVEL SECURITY;

-- 24/7 Cloud Telegram Bot jadvallari
CREATE TABLE IF NOT EXISTS public.sp_tg_cloud_bots (
  network_code TEXT PRIMARY KEY,
  bot_token TEXT NOT NULL,
  bot_username TEXT DEFAULT 'SavdoProBot',
  business_name TEXT DEFAULT 'SavdoPro',
  webhook_secret TEXT NOT NULL,
  webhook_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sp_tg_cloud_customers (
  network_code TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  telegram_chat_id BIGINT,
  telegram_username TEXT,
  link_status TEXT NOT NULL DEFAULT 'not_linked' CHECK (link_status IN ('not_linked', 'linked', 'disconnected')),
  token_hash TEXT,
  token_expires_at TIMESTAMPTZ,
  linked_at TIMESTAMPTZ,
  customer_name TEXT,
  balance_msg TEXT,
  sales_msg TEXT,
  payments_msg TEXT,
  history_msg TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_sp_tg_cloud_chat ON public.sp_tg_cloud_customers(telegram_chat_id);
CREATE INDEX IF NOT EXISTS idx_sp_tg_cloud_token ON public.sp_tg_cloud_customers(token_hash);

ALTER TABLE public.sp_tg_cloud_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_tg_cloud_customers ENABLE ROW LEVEL SECURITY;

-- Shaxsiy do'kon yaratish / parol o'rnatish / saytdan kirishda tekshirish + audit log RPC
DROP FUNCTION IF EXISTS public.sp_network_register_or_verify(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.sp_network_register_or_verify(
  _network_code TEXT,
  _title TEXT DEFAULT NULL,
  _owner_name TEXT DEFAULT NULL,
  _password_hash TEXT DEFAULT NULL,
  _mode TEXT DEFAULT 'verify',
  _old_password_hash TEXT DEFAULT NULL,
  _plain_password TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_code TEXT := lower(trim(COALESCE(_network_code, '')));
  v_row public.sp_networks%ROWTYPE;
BEGIN
  IF length(v_code) < 3 THEN
    RAISE EXCEPTION 'Do''kon kodi kamida 3 ta belgidan iborat bo''lishi kerak';
  END IF;

  SELECT * INTO v_row FROM public.sp_networks WHERE lower(code) = v_code LIMIT 1;

  IF _mode = 'create' THEN
    IF FOUND THEN
      RAISE EXCEPTION 'Bu do''kon kodi allaqachon band! Boshqa kod tanlang.';
    END IF;
    IF length(trim(COALESCE(_password_hash, ''))) < 8 THEN
      RAISE EXCEPTION 'Yangi do''kon uchun shaxsiy parol kiritilishi shart';
    END IF;
    INSERT INTO public.sp_networks (code, title, owner_name, admin_pin_hash, display_pin, updated_at)
    VALUES (
      v_code,
      COALESCE(NULLIF(trim(_title), ''), 'SavdoPro Do''kon'),
      NULLIF(trim(_owner_name), ''),
      trim(_password_hash),
      NULLIF(trim(_plain_password), ''),
      now()
    )
    RETURNING * INTO v_row;
    INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
    VALUES (v_row.code, COALESCE(NULLIF(trim(_owner_name), ''), 'Boshliq'), 'boss', NULLIF(trim(_plain_password), ''), 'created');
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'owner_name', v_row.owner_name,
      'hasPassword', true
    );
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'exists', false, 'hasPassword', false);
  END IF;

  IF _mode = 'set_password' THEN
    IF v_row.admin_pin_hash IS NOT NULL AND v_row.admin_pin_hash <> '' THEN
      IF COALESCE(trim(_old_password_hash), '') <> v_row.admin_pin_hash THEN
        INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
        VALUES (v_row.code, COALESCE(NULLIF(trim(_owner_name), ''), 'Foydalanuvchi'), 'boss', NULLIF(trim(_plain_password), ''), 'wrong_old_password');
        RAISE EXCEPTION 'Eski parol noto''g''ri!';
      END IF;
    END IF;
    IF length(trim(COALESCE(_password_hash, ''))) < 8 THEN
      RAISE EXCEPTION 'Yangi parol kiritilmadi';
    END IF;
    UPDATE public.sp_networks
    SET
      admin_pin_hash = trim(_password_hash),
      display_pin = COALESCE(NULLIF(trim(_plain_password), ''), display_pin),
      owner_name = COALESCE(NULLIF(trim(_owner_name), ''), owner_name),
      title = COALESCE(NULLIF(trim(_title), ''), title),
      updated_at = now()
    WHERE code = v_row.code;
    INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
    VALUES (v_row.code, COALESCE(NULLIF(trim(_owner_name), ''), 'Boshliq'), 'boss', NULLIF(trim(_plain_password), ''), 'password_set');
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'hasPassword', true
    );
  END IF;

  IF v_row.admin_pin_hash IS NULL OR v_row.admin_pin_hash = '' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'owner_name', v_row.owner_name,
      'hasPassword', false
    );
  END IF;

  IF COALESCE(trim(_password_hash), '') = v_row.admin_pin_hash THEN
    IF NULLIF(trim(_plain_password), '') IS NOT NULL THEN
      UPDATE public.sp_networks
      SET display_pin = COALESCE(display_pin, NULLIF(trim(_plain_password), ''))
      WHERE code = v_row.code AND (display_pin IS NULL OR display_pin = '');
    END IF;
    INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
    VALUES (v_row.code, COALESCE(NULLIF(trim(_owner_name), ''), 'Kiruvchi'), 'login', NULLIF(trim(_plain_password), ''), 'ok');
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'owner_name', v_row.owner_name,
      'hasPassword', true
    );
  END IF;

  IF length(trim(COALESCE(_password_hash, ''))) >= 8 THEN
    INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
    VALUES (v_row.code, COALESCE(NULLIF(trim(_owner_name), ''), 'Kiruvchi'), 'login', NULLIF(trim(_plain_password), ''), 'wrong_password');
  END IF;

  RETURN jsonb_build_object(
    'ok', false,
    'exists', true,
    'code', v_row.code,
    'title', v_row.title,
    'hasPassword', true
  );
END;
$$;

CREATE TABLE IF NOT EXISTS public.sp_sync_expenses (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'company',
  category TEXT NOT NULL DEFAULT 'Rasxod',
  amount NUMERIC NOT NULL DEFAULT 0,
  note TEXT,
  worker_id TEXT NOT NULL DEFAULT 'local-owner',
  worker_name TEXT NOT NULL DEFAULT 'Ishchi',
  branch_id TEXT,
  shift_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.sp_sync_returns (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  id TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  refund_method TEXT NOT NULL DEFAULT 'debt_reduce',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_return NUMERIC NOT NULL DEFAULT 0,
  note TEXT,
  worker_id TEXT NOT NULL DEFAULT 'local-owner',
  worker_name TEXT NOT NULL DEFAULT 'Ishchi',
  warehouse_id TEXT,
  branch_id TEXT,
  shift_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.sp_sync_cash_handovers (
  network_code TEXT NOT NULL REFERENCES public.sp_networks(code) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  id TEXT NOT NULL,
  worker_id TEXT NOT NULL DEFAULT 'local-owner',
  worker_name TEXT NOT NULL DEFAULT 'Ishchi',
  amount NUMERIC NOT NULL DEFAULT 0,
  handover_type TEXT NOT NULL DEFAULT 'cash',
  note TEXT,
  confirmed_by TEXT DEFAULT 'Boshliq',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (network_code, idempotency_key)
);

ALTER TABLE public.sp_sync_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_sync_cash_handovers ENABLE ROW LEVEL SECURITY;

-- Sotuv, to'lov, rasxod, vozvrat, tovar va mijoz yuborish RPC
DROP FUNCTION IF EXISTS public.sp_sync_push(TEXT, JSONB, JSONB, JSONB, JSONB, JSONB);
DROP FUNCTION IF EXISTS public.sp_sync_push(TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, TEXT);
CREATE OR REPLACE FUNCTION public.sp_sync_push(
  _network_code TEXT,
  _worker JSONB,
  _products JSONB DEFAULT '[]'::jsonb,
  _customers JSONB DEFAULT '[]'::jsonb,
  _sales JSONB DEFAULT '[]'::jsonb,
  _payments JSONB DEFAULT '[]'::jsonb,
  _password_hash TEXT DEFAULT NULL,
  _expenses JSONB DEFAULT '[]'::jsonb,
  _returns JSONB DEFAULT '[]'::jsonb,
  _cash_handovers JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_code TEXT := lower(trim(COALESCE(_network_code, '')));
  v_pin_hash TEXT;
  v_worker_id TEXT;
  v_worker_name TEXT;
  v_item JSONB;
  v_accepted_sales JSONB := '[]'::jsonb;
  v_accepted_payments JSONB := '[]'::jsonb;
BEGIN
  SELECT admin_pin_hash INTO v_pin_hash FROM public.sp_networks WHERE lower(code) = v_code LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ratsiya kanali (%) topilmadi', v_code;
  END IF;
  IF v_pin_hash IS NOT NULL AND v_pin_hash <> '' THEN
    IF COALESCE(trim(_password_hash), '') <> v_pin_hash THEN
      RAISE EXCEPTION 'Kanal paroli talab qilinadi yoki noto''g''ri! Tarmoq bo''limidan kanal parolini kiriting.';
    END IF;
  END IF;
  _network_code := v_code;

  v_worker_id := COALESCE(_worker->>'workerId', 'local-owner');
  v_worker_name := COALESCE(NULLIF(_worker->>'workerName', ''), 'Ishchi');

  INSERT INTO public.sp_sync_workers (network_code, worker_id, worker_name, worker_role, branch_label, device_id, app_version, pending_count, last_seen_at)
  VALUES (
    _network_code,
    v_worker_id,
    v_worker_name,
    COALESCE(_worker->>'workerRole', 'worker'),
    COALESCE(_worker->>'branchLabel', 'Asosiy'),
    _worker->>'deviceId',
    _worker->>'appVersion',
    COALESCE((_worker->>'pendingCount')::int, 0),
    now()
  )
  ON CONFLICT (network_code, worker_id) DO UPDATE SET
    worker_name = EXCLUDED.worker_name,
    worker_role = EXCLUDED.worker_role,
    branch_label = EXCLUDED.branch_label,
    device_id = EXCLUDED.device_id,
    app_version = EXCLUDED.app_version,
    pending_count = EXCLUDED.pending_count,
    last_seen_at = now();

  FOR v_item IN SELECT * FROM jsonb_array_elements(_products)
  LOOP
    INSERT INTO public.sp_sync_products (network_code, id, name, category, unit, sell_price, cost_price, pinned, in_chart, sort_order, updated_at, price_updated_at, deleted_at)
    VALUES (
      _network_code,
      v_item->>'id',
      v_item->>'name',
      v_item->>'category',
      v_item->>'unit',
      COALESCE((v_item->>'sell_price')::numeric, 0),
      COALESCE((v_item->>'cost_price')::numeric, 0),
      COALESCE((v_item->>'pinned')::boolean, true),
      COALESCE((v_item->>'in_chart')::boolean, true),
      (v_item->>'sort_order')::int,
      COALESCE((v_item->>'updated_at')::timestamptz, now()),
      (v_item->>'price_updated_at')::timestamptz,
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, id) DO UPDATE SET
      name = EXCLUDED.name,
      category = EXCLUDED.category,
      unit = EXCLUDED.unit,
      sell_price = CASE WHEN EXCLUDED.updated_at >= sp_sync_products.updated_at THEN EXCLUDED.sell_price ELSE sp_sync_products.sell_price END,
      cost_price = CASE WHEN EXCLUDED.updated_at >= sp_sync_products.updated_at THEN EXCLUDED.cost_price ELSE sp_sync_products.cost_price END,
      pinned = EXCLUDED.pinned,
      in_chart = EXCLUDED.in_chart,
      sort_order = EXCLUDED.sort_order,
      updated_at = GREATEST(EXCLUDED.updated_at, sp_sync_products.updated_at),
      price_updated_at = COALESCE(EXCLUDED.price_updated_at, sp_sync_products.price_updated_at),
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_products.deleted_at);
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_customers)
  LOOP
    INSERT INTO public.sp_sync_customers (
      network_code, id, name, phone, address, latitude, longitude, image_url, credit_limit,
      debt_promise_date, debt_promise_note, opening_balance, pinned, created_by, worker_name, created_at, updated_at, deleted_at
    )
    VALUES (
      _network_code,
      v_item->>'id',
      v_item->>'name',
      v_item->>'phone',
      v_item->>'address',
      CASE WHEN v_item->>'latitude' IS NOT NULL AND v_item->>'latitude' <> '' THEN (v_item->>'latitude')::double precision ELSE NULL END,
      CASE WHEN v_item->>'longitude' IS NOT NULL AND v_item->>'longitude' <> '' THEN (v_item->>'longitude')::double precision ELSE NULL END,
      NULLIF(v_item->>'image_url', ''),
      COALESCE((v_item->>'credit_limit')::numeric, 0),
      NULLIF(v_item->>'debt_promise_date', ''),
      NULLIF(v_item->>'debt_promise_note', ''),
      COALESCE((v_item->>'opening_balance')::numeric, 0),
      COALESCE((v_item->>'pinned')::boolean, false),
      v_item->>'created_by',
      v_item->>'worker_name',
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      COALESCE((v_item->>'updated_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, id) DO UPDATE SET
      name = EXCLUDED.name,
      phone = COALESCE(EXCLUDED.phone, sp_sync_customers.phone),
      address = COALESCE(EXCLUDED.address, sp_sync_customers.address),
      latitude = COALESCE(EXCLUDED.latitude, sp_sync_customers.latitude),
      longitude = COALESCE(EXCLUDED.longitude, sp_sync_customers.longitude),
      image_url = COALESCE(EXCLUDED.image_url, sp_sync_customers.image_url),
      credit_limit = EXCLUDED.credit_limit,
      debt_promise_date = EXCLUDED.debt_promise_date,
      debt_promise_note = EXCLUDED.debt_promise_note,
      opening_balance = EXCLUDED.opening_balance,
      pinned = EXCLUDED.pinned,
      updated_at = COALESCE(EXCLUDED.updated_at, now()),
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_customers.deleted_at);
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_sales)
  LOOP
    INSERT INTO public.sp_sync_sales (
      network_code, idempotency_key, id, customer_id, customer_name, branch_id, warehouse_id,
      subtotal, discount_amount, total_sale, total_cost, profit, amount_paid, remaining_debt,
      payment_method, cash_paid, click_paid, status, worker_id, worker_name, device_id, note, items, created_at
    )
    VALUES (
      _network_code,
      COALESCE(v_item->>'idempotency_key', v_item->>'id'),
      v_item->>'id',
      v_item->>'customer_id',
      v_item->>'customer_name',
      v_item->>'branch_id',
      v_item->>'warehouse_id',
      COALESCE((v_item->>'subtotal')::numeric, 0),
      COALESCE((v_item->>'discount_amount')::numeric, 0),
      COALESCE((v_item->>'total_sale')::numeric, 0),
      COALESCE((v_item->>'total_cost')::numeric, 0),
      COALESCE((v_item->>'profit')::numeric, 0),
      COALESCE((v_item->>'amount_paid')::numeric, 0),
      COALESCE((v_item->>'remaining_debt')::numeric, 0),
      COALESCE(v_item->>'payment_method', 'cash'),
      COALESCE((v_item->>'cash_paid')::numeric, 0),
      COALESCE((v_item->>'click_paid')::numeric, 0),
      COALESCE(v_item->>'status', 'completed'),
      COALESCE(v_item->>'worker_id', v_item->>'created_by', v_worker_id),
      COALESCE(v_item->>'cashier_name', v_item->>'worker_name', v_worker_name),
      COALESCE(v_item->>'device_id', _worker->>'deviceId'),
      v_item->>'note',
      COALESCE(v_item->'items', '[]'::jsonb),
      COALESCE((v_item->>'created_at')::timestamptz, now())
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      status = EXCLUDED.status,
      customer_id = EXCLUDED.customer_id,
      customer_name = EXCLUDED.customer_name,
      subtotal = EXCLUDED.subtotal,
      discount_amount = EXCLUDED.discount_amount,
      total_sale = EXCLUDED.total_sale,
      total_cost = EXCLUDED.total_cost,
      profit = EXCLUDED.profit,
      amount_paid = EXCLUDED.amount_paid,
      remaining_debt = EXCLUDED.remaining_debt,
      payment_method = EXCLUDED.payment_method,
      cash_paid = EXCLUDED.cash_paid,
      click_paid = EXCLUDED.click_paid,
      items = EXCLUDED.items,
      note = EXCLUDED.note,
      synced_at = now();
    v_accepted_sales := v_accepted_sales || jsonb_build_array(COALESCE(v_item->>'idempotency_key', v_item->>'id'));
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_payments)
  LOOP
    INSERT INTO public.sp_sync_payments (
      network_code, idempotency_key, id, sale_id, customer_id, customer_name,
      amount, method, note, worker_id, worker_name, device_id, created_at, deleted_at
    )
    VALUES (
      _network_code,
      COALESCE(v_item->>'idempotency_key', v_item->>'id'),
      v_item->>'id',
      v_item->>'sale_id',
      v_item->>'customer_id',
      v_item->>'customer_name',
      COALESCE((v_item->>'amount')::numeric, 0),
      COALESCE(v_item->>'method', 'cash'),
      v_item->>'note',
      COALESCE(v_item->>'worker_id', v_item->>'created_by', v_worker_id),
      COALESCE(v_item->>'worker_name', v_worker_name),
      COALESCE(v_item->>'device_id', _worker->>'deviceId'),
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      amount = EXCLUDED.amount,
      method = EXCLUDED.method,
      note = EXCLUDED.note,
      deleted_at = EXCLUDED.deleted_at,
      synced_at = now();
    v_accepted_payments := v_accepted_payments || jsonb_build_array(COALESCE(v_item->>'idempotency_key', v_item->>'id'));
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(_expenses, '[]'::jsonb))
  LOOP
    INSERT INTO public.sp_sync_expenses (
      network_code, idempotency_key, id, scope, category, amount, note,
      worker_id, worker_name, branch_id, shift_id, created_at, deleted_at
    )
    VALUES (
      _network_code,
      COALESCE(v_item->>'idempotency_key', v_item->>'id'),
      v_item->>'id',
      COALESCE(v_item->>'scope', 'company'),
      COALESCE(v_item->>'category', 'Rasxod'),
      COALESCE((v_item->>'amount')::numeric, 0),
      v_item->>'note',
      COALESCE(v_item->>'worker_id', v_worker_id),
      COALESCE(v_item->>'worker_name', v_worker_name),
      v_item->>'branch_id',
      v_item->>'shift_id',
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      scope = EXCLUDED.scope,
      category = EXCLUDED.category,
      amount = EXCLUDED.amount,
      note = EXCLUDED.note,
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_expenses.deleted_at),
      synced_at = now();
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(_returns, '[]'::jsonb))
  LOOP
    INSERT INTO public.sp_sync_returns (
      network_code, idempotency_key, id, customer_id, customer_name, refund_method,
      items, total_return, note, worker_id, worker_name, warehouse_id, branch_id, shift_id, created_at, deleted_at
    )
    VALUES (
      _network_code,
      COALESCE(v_item->>'idempotency_key', v_item->>'id'),
      v_item->>'id',
      v_item->>'customer_id',
      v_item->>'customer_name',
      COALESCE(v_item->>'refund_method', 'debt_reduce'),
      COALESCE(v_item->'items', '[]'::jsonb),
      COALESCE((v_item->>'total_return')::numeric, 0),
      v_item->>'note',
      COALESCE(v_item->>'worker_id', v_worker_id),
      COALESCE(v_item->>'worker_name', v_worker_name),
      v_item->>'warehouse_id',
      v_item->>'branch_id',
      v_item->>'shift_id',
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      refund_method = EXCLUDED.refund_method,
      items = EXCLUDED.items,
      total_return = EXCLUDED.total_return,
      note = EXCLUDED.note,
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_returns.deleted_at),
      synced_at = now();
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(_cash_handovers, '[]'::jsonb))
  LOOP
    INSERT INTO public.sp_sync_cash_handovers (
      network_code, idempotency_key, id, worker_id, worker_name, amount, handover_type,
      note, confirmed_by, created_at, deleted_at
    )
    VALUES (
      _network_code,
      COALESCE(v_item->>'idempotency_key', v_item->>'id'),
      v_item->>'id',
      COALESCE(v_item->>'worker_id', v_worker_id),
      COALESCE(v_item->>'worker_name', v_worker_name),
      COALESCE((v_item->>'amount')::numeric, 0),
      COALESCE(v_item->>'handover_type', 'cash'),
      v_item->>'note',
      COALESCE(v_item->>'confirmed_by', 'Boshliq'),
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      amount = EXCLUDED.amount,
      note = EXCLUDED.note,
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_cash_handovers.deleted_at),
      synced_at = now();
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'acceptedSales', v_accepted_sales,
    'acceptedPayments', v_accepted_payments,
    'serverTime', now()
  );
END;
$$;

DROP FUNCTION IF EXISTS public.sp_sync_overview(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.sp_sync_overview(TEXT);
CREATE OR REPLACE FUNCTION public.sp_sync_overview(
  _network_code TEXT,
  _password_hash TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_code TEXT := lower(trim(COALESCE(_network_code, '')));
  v_pin_hash TEXT;
  v_display_pin TEXT;
BEGIN
  SELECT admin_pin_hash, display_pin INTO v_pin_hash, v_display_pin FROM public.sp_networks WHERE lower(code) = v_code LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ratsiya kanali (%) topilmadi', v_code;
  END IF;
  IF v_pin_hash IS NOT NULL AND v_pin_hash <> '' THEN
    IF COALESCE(trim(_password_hash), '') <> v_pin_hash THEN
      RAISE EXCEPTION 'Kanal paroli talab qilinadi yoki noto''g''ri!';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'serverTime', now(),
    'channelPin', v_display_pin,
    'authLogs', COALESCE((SELECT jsonb_agg(row_to_json(l)) FROM (SELECT id, actor_name, actor_role, entered_pin, status, created_at FROM public.sp_auth_logs WHERE network_code = v_code ORDER BY created_at DESC LIMIT 40) l), '[]'::jsonb),
    'workers', COALESCE((SELECT jsonb_agg(row_to_json(w)) FROM public.sp_sync_workers w WHERE w.network_code = v_code), '[]'::jsonb),
    'products', COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM public.sp_sync_products p WHERE p.network_code = v_code AND p.deleted_at IS NULL), '[]'::jsonb),
    'customers', COALESCE((SELECT jsonb_agg(row_to_json(c)) FROM public.sp_sync_customers c WHERE c.network_code = v_code AND c.deleted_at IS NULL), '[]'::jsonb),
    'deletedProductIds', COALESCE((SELECT jsonb_agg(p.id) FROM public.sp_sync_products p WHERE p.network_code = v_code AND p.deleted_at IS NOT NULL), '[]'::jsonb),
    'deletedCustomerIds', COALESCE((SELECT jsonb_agg(c.id) FROM public.sp_sync_customers c WHERE c.network_code = v_code AND c.deleted_at IS NOT NULL), '[]'::jsonb),
    'rolledBackSaleIds', COALESCE((SELECT jsonb_agg(s.id) FROM public.sp_sync_sales s WHERE s.network_code = v_code AND s.status = 'rolled_back'), '[]'::jsonb),
    'deletedPaymentIds', COALESCE((SELECT jsonb_agg(pay.id) FROM public.sp_sync_payments pay WHERE pay.network_code = v_code AND pay.deleted_at IS NOT NULL), '[]'::jsonb),
    'deletedExpenseIds', COALESCE((SELECT jsonb_agg(e.id) FROM public.sp_sync_expenses e WHERE e.network_code = v_code AND e.deleted_at IS NOT NULL), '[]'::jsonb),
    'deletedReturnIds', COALESCE((SELECT jsonb_agg(r.id) FROM public.sp_sync_returns r WHERE r.network_code = v_code AND r.deleted_at IS NOT NULL), '[]'::jsonb),
    'deletedHandoverIds', COALESCE((SELECT jsonb_agg(h.id) FROM public.sp_sync_cash_handovers h WHERE h.network_code = v_code AND h.deleted_at IS NOT NULL), '[]'::jsonb),
    'sales', COALESCE((SELECT jsonb_agg(row_to_json(s) ORDER BY s.created_at DESC) FROM public.sp_sync_sales s WHERE s.network_code = v_code AND s.status <> 'rolled_back'), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(row_to_json(pay) ORDER BY pay.created_at DESC) FROM public.sp_sync_payments pay WHERE pay.network_code = v_code AND pay.deleted_at IS NULL), '[]'::jsonb),
    'expenses', COALESCE((SELECT jsonb_agg(row_to_json(e) ORDER BY e.created_at DESC) FROM public.sp_sync_expenses e WHERE e.network_code = v_code AND e.deleted_at IS NULL), '[]'::jsonb),
    'returns', COALESCE((SELECT jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC) FROM public.sp_sync_returns r WHERE r.network_code = v_code AND r.deleted_at IS NULL), '[]'::jsonb),
    'cashHandovers', COALESCE((SELECT jsonb_agg(row_to_json(h) ORDER BY h.created_at DESC) FROM public.sp_sync_cash_handovers h WHERE h.network_code = v_code AND h.deleted_at IS NULL), '[]'::jsonb)
  );
END;
$$;

-- Glavni Admin (Bosh Admin) — barcha kanallar, parollar va kirish tarixini ko'rish RPC
CREATE OR REPLACE FUNCTION public.sp_super_admin_overview(
  _master_hash TEXT,
  _mode TEXT DEFAULT 'inspect',
  _target_code TEXT DEFAULT NULL,
  _new_pin_hash TEXT DEFAULT NULL,
  _new_plain_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_saved_master TEXT;
  v_clean_master TEXT := trim(COALESCE(_master_hash, ''));
BEGIN
  SELECT master_hash INTO v_saved_master FROM public.sp_admin_settings WHERE id = 'master' LIMIT 1;

  IF NOT FOUND THEN
    IF _mode = 'setup' AND length(v_clean_master) >= 8 THEN
      INSERT INTO public.sp_admin_settings (id, master_hash, updated_at)
      VALUES ('master', v_clean_master, now());
      v_saved_master := v_clean_master;
    ELSE
      RETURN jsonb_build_object('ok', false, 'hasMaster', false);
    END IF;
  END IF;

  IF v_clean_master <> v_saved_master THEN
    RETURN jsonb_build_object('ok', false, 'hasMaster', true, 'error', 'Glavni Admin paroli noto''g''ri!');
  END IF;

  IF _mode = 'reset_store_pin' AND NULLIF(trim(_target_code), '') IS NOT NULL THEN
    UPDATE public.sp_networks
    SET
      admin_pin_hash = NULLIF(trim(_new_pin_hash), ''),
      display_pin = NULLIF(trim(_new_plain_pin), ''),
      updated_at = now()
    WHERE lower(code) = lower(trim(_target_code));
    INSERT INTO public.sp_auth_logs (network_code, actor_name, actor_role, entered_pin, status)
    VALUES (lower(trim(_target_code)), 'Glavni Admin', 'super_admin', NULLIF(trim(_new_plain_pin), ''), 'admin_reset');
  ELSIF _mode = 'delete_store' AND NULLIF(trim(_target_code), '') IS NOT NULL THEN
    IF lower(trim(_target_code)) <> 'savdopro-2026' THEN
      DELETE FROM public.sp_networks WHERE lower(code) = lower(trim(_target_code));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'hasMaster', true,
    'networks', COALESCE((
      SELECT jsonb_agg(row_to_json(n) ORDER BY n.updated_at DESC)
      FROM (
        SELECT
          net.code,
          net.title,
          net.owner_name,
          net.display_pin,
          (net.admin_pin_hash IS NOT NULL AND net.admin_pin_hash <> '') AS has_password,
          net.created_at,
          net.updated_at,
          (SELECT count(*)::int FROM public.sp_sync_workers w WHERE w.network_code = net.code) AS workers_count,
          (SELECT count(*)::int FROM public.sp_sync_sales s WHERE s.network_code = net.code AND s.status <> 'rolled_back') AS sales_count
        FROM public.sp_networks net
      ) n
    ), '[]'::jsonb),
    'workers', COALESCE((SELECT jsonb_agg(row_to_json(w) ORDER BY w.last_seen_at DESC) FROM public.sp_sync_workers w), '[]'::jsonb),
    'authLogs', COALESCE((
      SELECT jsonb_agg(row_to_json(l))
      FROM (
        SELECT id, network_code, actor_name, actor_role, entered_pin, status, created_at
        FROM public.sp_auth_logs
        ORDER BY created_at DESC
        LIMIT 100
      ) l
    ), '[]'::jsonb)
  );
END;
$$;

-- Telegram Cloud Bot RPC funksiyalari
CREATE OR REPLACE FUNCTION public.sp_tg_sync_state(
  p_network_code TEXT,
  p_bot_token TEXT,
  p_bot_username TEXT,
  p_business_name TEXT,
  p_webhook_secret TEXT,
  p_webhook_enabled BOOLEAN,
  p_customers JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cust JSONB;
  v_upserted INT := 0;
BEGIN
  IF coalesce(trim(p_network_code), '') = '' OR coalesce(trim(p_bot_token), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'network_code va bot_token majburiy');
  END IF;

  INSERT INTO public.sp_tg_cloud_bots (
    network_code, bot_token, bot_username, business_name, webhook_secret, webhook_enabled, updated_at
  )
  VALUES (
    trim(p_network_code),
    trim(p_bot_token),
    coalesce(nullif(trim(p_bot_username), ''), 'SavdoProBot'),
    coalesce(nullif(trim(p_business_name), ''), 'SavdoPro'),
    coalesce(nullif(trim(p_webhook_secret), ''), md5(p_bot_token || p_network_code)),
    coalesce(p_webhook_enabled, true),
    now()
  )
  ON CONFLICT (network_code) DO UPDATE SET
    bot_token = EXCLUDED.bot_token,
    bot_username = EXCLUDED.bot_username,
    business_name = EXCLUDED.business_name,
    webhook_secret = EXCLUDED.webhook_secret,
    webhook_enabled = EXCLUDED.webhook_enabled,
    updated_at = now();

  IF jsonb_typeof(p_customers) = 'array' THEN
    FOR v_cust IN SELECT * FROM jsonb_array_elements(p_customers)
    LOOP
      INSERT INTO public.sp_tg_cloud_customers (
        network_code, customer_id, telegram_chat_id, telegram_username,
        link_status, token_hash, token_expires_at, linked_at,
        customer_name, balance_msg, sales_msg, payments_msg, history_msg, updated_at
      )
      VALUES (
        trim(p_network_code),
        trim(v_cust->>'customerId'),
        nullif(v_cust->>'telegramChatId', '')::BIGINT,
        nullif(v_cust->>'telegramUsername', ''),
        coalesce(nullif(v_cust->>'linkStatus', ''), 'not_linked'),
        nullif(v_cust->>'tokenHash', ''),
        nullif(v_cust->>'tokenExpiresAt', '')::TIMESTAMPTZ,
        nullif(v_cust->>'linkedAt', '')::TIMESTAMPTZ,
        nullif(v_cust->>'customerName', ''),
        nullif(v_cust->>'balanceMsg', ''),
        nullif(v_cust->>'salesMsg', ''),
        nullif(v_cust->>'paymentsMsg', ''),
        nullif(v_cust->>'historyMsg', ''),
        now()
      )
      ON CONFLICT (network_code, customer_id) DO UPDATE SET
        telegram_chat_id = coalesce(EXCLUDED.telegram_chat_id, public.sp_tg_cloud_customers.telegram_chat_id),
        telegram_username = coalesce(EXCLUDED.telegram_username, public.sp_tg_cloud_customers.telegram_username),
        link_status = CASE
          WHEN public.sp_tg_cloud_customers.link_status = 'linked' AND EXCLUDED.link_status = 'not_linked'
          THEN 'linked'
          ELSE EXCLUDED.link_status
        END,
        token_hash = coalesce(EXCLUDED.token_hash, public.sp_tg_cloud_customers.token_hash),
        token_expires_at = coalesce(EXCLUDED.token_expires_at, public.sp_tg_cloud_customers.token_expires_at),
        linked_at = coalesce(EXCLUDED.linked_at, public.sp_tg_cloud_customers.linked_at),
        customer_name = coalesce(EXCLUDED.customer_name, public.sp_tg_cloud_customers.customer_name),
        balance_msg = coalesce(EXCLUDED.balance_msg, public.sp_tg_cloud_customers.balance_msg),
        sales_msg = coalesce(EXCLUDED.sales_msg, public.sp_tg_cloud_customers.sales_msg),
        payments_msg = coalesce(EXCLUDED.payments_msg, public.sp_tg_cloud_customers.payments_msg),
        history_msg = coalesce(EXCLUDED.history_msg, public.sp_tg_cloud_customers.history_msg),
        updated_at = now();

      v_upserted := v_upserted + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'syncedCustomers', v_upserted);
END;
$$;

CREATE OR REPLACE FUNCTION public.sp_tg_save_pending_token(
  p_network_code TEXT,
  p_customer_id TEXT,
  p_customer_name TEXT,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.sp_tg_cloud_customers (
    network_code, customer_id, link_status, token_hash, token_expires_at, customer_name, updated_at
  )
  VALUES (
    trim(p_network_code), trim(p_customer_id), 'not_linked', trim(p_token_hash), p_expires_at, nullif(trim(p_customer_name), ''), now()
  )
  ON CONFLICT (network_code, customer_id) DO UPDATE SET
    token_hash = EXCLUDED.token_hash,
    token_expires_at = EXCLUDED.token_expires_at,
    customer_name = coalesce(EXCLUDED.customer_name, public.sp_tg_cloud_customers.customer_name),
    updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.sp_tg_pull_links(p_network_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN coalesce(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'customerId', customer_id,
          'telegramChatId', telegram_chat_id,
          'telegramUsername', telegram_username,
          'linkStatus', link_status,
          'linkedAt', linked_at,
          'updatedAt', updated_at
        )
      )
      FROM public.sp_tg_cloud_customers
      WHERE network_code = trim(p_network_code)
        AND link_status = 'linked'
        AND telegram_chat_id IS NOT NULL
    ),
    '[]'::jsonb
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sp_network_register_or_verify(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_sync_push(TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, TEXT, JSONB, JSONB, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_sync_overview(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_super_admin_overview(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_tg_sync_state(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_tg_save_pending_token(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_tg_pull_links(TEXT) TO anon, authenticated;

-- PostgREST schema keshini darhol yangilash (schema cache xatosini yo'qotadi!)
NOTIFY pgrst, 'reload schema';
