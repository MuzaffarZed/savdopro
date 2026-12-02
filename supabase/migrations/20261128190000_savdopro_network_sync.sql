-- ==============================================================================
-- SavdoPro Yagona Tarmoq & Oflayn Sinxronizatsiya Jadvallari (v2.5.0+)
-- Cheksiz miqdor, erkin narx va 2+ ishchi bitta mijozga sotganda qarz
-- to'qnashuvisiz (Append-Only Event Log) ishlashi uchun mo'ljallangan.
-- Dasturchi: MuzaffarZed
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.sp_networks (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'SavdoPro Tarmoq',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
  opening_balance NUMERIC NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  worker_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (network_code, id)
);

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

-- RPC funksiyalari faqat to'g'ri network_code taqdim etilgandagina ishlaydi (RLS dan tashqari to'g'ridan-to'g'ri jadvalga kirish bloklangan)
CREATE OR REPLACE FUNCTION public.sp_sync_push(
  _network_code TEXT,
  _worker JSONB,
  _products JSONB DEFAULT '[]'::jsonb,
  _customers JSONB DEFAULT '[]'::jsonb,
  _sales JSONB DEFAULT '[]'::jsonb,
  _payments JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_worker_id TEXT;
  v_worker_name TEXT;
  v_item JSONB;
  v_accepted_sales JSONB := '[]'::jsonb;
  v_accepted_payments JSONB := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sp_networks WHERE code = _network_code) THEN
    RAISE EXCEPTION 'Tarmoq kodi noto''g''ri yoki mavjud emas';
  END IF;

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
    INSERT INTO public.sp_sync_products (network_code, id, name, category, unit, sell_price, cost_price, pinned, in_chart, sort_order, updated_at, deleted_at)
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
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, id) DO UPDATE SET
      name = EXCLUDED.name,
      category = EXCLUDED.category,
      unit = EXCLUDED.unit,
      sell_price = EXCLUDED.sell_price,
      cost_price = EXCLUDED.cost_price,
      pinned = EXCLUDED.pinned,
      in_chart = EXCLUDED.in_chart,
      sort_order = EXCLUDED.sort_order,
      updated_at = EXCLUDED.updated_at,
      deleted_at = EXCLUDED.deleted_at;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_customers)
  LOOP
    INSERT INTO public.sp_sync_customers (network_code, id, name, phone, address, opening_balance, pinned, created_by, worker_name, created_at, deleted_at)
    VALUES (
      _network_code,
      v_item->>'id',
      v_item->>'name',
      v_item->>'phone',
      v_item->>'address',
      COALESCE((v_item->>'opening_balance')::numeric, 0),
      COALESCE((v_item->>'pinned')::boolean, false),
      v_item->>'created_by',
      v_item->>'worker_name',
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, id) DO UPDATE SET
      name = EXCLUDED.name,
      phone = EXCLUDED.phone,
      address = EXCLUDED.address,
      opening_balance = EXCLUDED.opening_balance,
      pinned = EXCLUDED.pinned,
      deleted_at = EXCLUDED.deleted_at;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_sales)
  LOOP
    INSERT INTO public.sp_sync_sales (
      network_code, idempotency_key, id, customer_id, customer_name, branch_id, warehouse_id,
      subtotal, discount_amount, total_sale, total_cost, profit, amount_paid, remaining_debt,
      payment_method, cash_paid, click_paid, status, worker_id, worker_name, device_id, note, items, created_at
    ) VALUES (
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
      COALESCE(v_item->>'cashier_name', v_worker_name),
      v_item->>'device_id',
      v_item->>'note',
      COALESCE(v_item->'items', '[]'::jsonb),
      COALESCE((v_item->>'created_at')::timestamptz, now())
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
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
      status = EXCLUDED.status,
      note = EXCLUDED.note,
      items = EXCLUDED.items,
      synced_at = now();

    v_accepted_sales := v_accepted_sales || to_jsonb(COALESCE(v_item->>'idempotency_key', v_item->>'id'));
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_payments)
  LOOP
    INSERT INTO public.sp_sync_payments (
      network_code, idempotency_key, id, sale_id, customer_id, customer_name,
      amount, method, note, worker_id, worker_name, device_id, created_at, deleted_at
    ) VALUES (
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
      v_item->>'device_id',
      COALESCE((v_item->>'created_at')::timestamptz, now()),
      (v_item->>'deleted_at')::timestamptz
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      amount = EXCLUDED.amount,
      method = EXCLUDED.method,
      note = EXCLUDED.note,
      deleted_at = EXCLUDED.deleted_at,
      synced_at = now();

    v_accepted_payments := v_accepted_payments || to_jsonb(COALESCE(v_item->>'idempotency_key', v_item->>'id'));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'acceptedSales', v_accepted_sales,
    'acceptedPayments', v_accepted_payments,
    'serverTime', now()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sp_sync_overview(
  _network_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sp_networks WHERE code = _network_code) THEN
    RAISE EXCEPTION 'Tarmoq kodi noto''g''ri';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'serverTime', now(),
    'workers', COALESCE((SELECT jsonb_agg(row_to_json(w)) FROM public.sp_sync_workers w WHERE w.network_code = _network_code), '[]'::jsonb),
    'products', COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM public.sp_sync_products p WHERE p.network_code = _network_code AND p.deleted_at IS NULL), '[]'::jsonb),
    'customers', COALESCE((SELECT jsonb_agg(row_to_json(c)) FROM public.sp_sync_customers c WHERE c.network_code = _network_code AND c.deleted_at IS NULL), '[]'::jsonb),
    'sales', COALESCE((SELECT jsonb_agg(row_to_json(s) ORDER BY s.created_at DESC) FROM public.sp_sync_sales s WHERE s.network_code = _network_code AND s.status <> 'rolled_back'), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(row_to_json(pay) ORDER BY pay.created_at DESC) FROM public.sp_sync_payments pay WHERE pay.network_code = _network_code AND pay.deleted_at IS NULL), '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sp_sync_push(TEXT, JSONB, JSONB, JSONB, JSONB, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_sync_overview(TEXT) TO anon, authenticated;
