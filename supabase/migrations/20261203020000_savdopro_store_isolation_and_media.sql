-- ==============================================================================
-- SavdoPro Multi-Store Isolation, Store Password & Customer Media Sync (v2.6.21)
-- Har bir do'konning shaxsiy kodi + paroli, Boshliq & Ishchi profillari,
-- hamda mijoz do'kon rasmi va GPS lokatsiyasini 2 tomonlama sinxronlash.
-- Dasturchi: MuzaffarZed
-- ==============================================================================

-- 1. sp_networks ga do'kon egasi va shaxsiy veb/admin parol hashini qo'shish
ALTER TABLE public.sp_networks
  ADD COLUMN IF NOT EXISTS admin_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS owner_name TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 2. sp_sync_customers ga GPS lokatsiya, do'kon rasmi, qarz limiti va updated_at qo'shish
ALTER TABLE public.sp_sync_customers
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 3. Shaxsiy do'kon yaratish / parol o'rnatish / saytdan kirishda tekshirish RPC
CREATE OR REPLACE FUNCTION public.sp_network_register_or_verify(
  _network_code TEXT,
  _title TEXT DEFAULT NULL,
  _owner_name TEXT DEFAULT NULL,
  _password_hash TEXT DEFAULT NULL,
  _mode TEXT DEFAULT 'verify',
  _old_password_hash TEXT DEFAULT NULL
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
    INSERT INTO public.sp_networks (code, title, owner_name, admin_pin_hash, updated_at)
    VALUES (
      v_code,
      COALESCE(NULLIF(trim(_title), ''), 'SavdoPro Do''kon'),
      NULLIF(trim(_owner_name), ''),
      trim(_password_hash),
      now()
    )
    RETURNING * INTO v_row;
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
        RAISE EXCEPTION 'Eski parol noto''g''ri!';
      END IF;
    END IF;
    IF length(trim(COALESCE(_password_hash, ''))) < 8 THEN
      RAISE EXCEPTION 'Yangi parol kiritilmadi';
    END IF;
    UPDATE public.sp_networks
    SET
      admin_pin_hash = trim(_password_hash),
      owner_name = COALESCE(NULLIF(trim(_owner_name), ''), owner_name),
      title = COALESCE(NULLIF(trim(_title), ''), title),
      updated_at = now()
    WHERE code = v_row.code;
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'hasPassword', true
    );
  END IF;

  -- Default: 'verify'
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
    RETURN jsonb_build_object(
      'ok', true,
      'exists', true,
      'code', v_row.code,
      'title', v_row.title,
      'owner_name', v_row.owner_name,
      'hasPassword', true
    );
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

-- 4. sp_sync_push ni yangilash (do'kon rasmi, GPS lokatsiya, credit_limit va updated_at saqlanadi)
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
      deleted_at = COALESCE(EXCLUDED.deleted_at, sp_sync_products.deleted_at);
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(_customers)
  LOOP
    INSERT INTO public.sp_sync_customers (
      network_code, id, name, phone, address, latitude, longitude, image_url, credit_limit,
      opening_balance, pinned, created_by, worker_name, created_at, updated_at, deleted_at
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
      credit_limit = CASE WHEN EXCLUDED.credit_limit > 0 THEN EXCLUDED.credit_limit ELSE sp_sync_customers.credit_limit END,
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
      COALESCE(v_item->>'worker_id', v_worker_id),
      COALESCE(v_item->>'cashier_name', v_item->>'worker_name', v_worker_name),
      COALESCE(v_item->>'device_id', _worker->>'deviceId'),
      v_item->>'note',
      COALESCE(v_item->'items', '[]'::jsonb),
      COALESCE((v_item->>'created_at')::timestamptz, now())
    )
    ON CONFLICT (network_code, idempotency_key) DO UPDATE SET
      status = EXCLUDED.status,
      total_sale = EXCLUDED.total_sale,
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
      COALESCE(v_item->>'worker_id', v_worker_id),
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

  RETURN jsonb_build_object(
    'ok', true,
    'acceptedSales', v_accepted_sales,
    'acceptedPayments', v_accepted_payments,
    'serverTime', now()
  );
END;
$$;

-- 5. sp_sync_overview ni yangilash (deleted IDs va barcha mijoz media/GPS maydonlari bilan)
CREATE OR REPLACE FUNCTION public.sp_sync_overview(_network_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sp_networks WHERE code = _network_code) THEN
    RAISE EXCEPTION 'Tarmoq kodi topilmadi';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'serverTime', now(),
    'workers', COALESCE((SELECT jsonb_agg(row_to_json(w)) FROM public.sp_sync_workers w WHERE w.network_code = _network_code), '[]'::jsonb),
    'products', COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM public.sp_sync_products p WHERE p.network_code = _network_code AND p.deleted_at IS NULL), '[]'::jsonb),
    'customers', COALESCE((SELECT jsonb_agg(row_to_json(c)) FROM public.sp_sync_customers c WHERE c.network_code = _network_code AND c.deleted_at IS NULL), '[]'::jsonb),
    'deletedProductIds', COALESCE((SELECT jsonb_agg(p.id) FROM public.sp_sync_products p WHERE p.network_code = _network_code AND p.deleted_at IS NOT NULL), '[]'::jsonb),
    'deletedCustomerIds', COALESCE((SELECT jsonb_agg(c.id) FROM public.sp_sync_customers c WHERE c.network_code = _network_code AND c.deleted_at IS NOT NULL), '[]'::jsonb),
    'sales', COALESCE((SELECT jsonb_agg(row_to_json(s) ORDER BY s.created_at DESC) FROM public.sp_sync_sales s WHERE s.network_code = _network_code AND s.status <> 'rolled_back'), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(row_to_json(pay) ORDER BY pay.created_at DESC) FROM public.sp_sync_payments pay WHERE pay.network_code = _network_code AND pay.deleted_at IS NULL), '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sp_network_register_or_verify(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_sync_push(TEXT, JSONB, JSONB, JSONB, JSONB, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_sync_overview(TEXT) TO anon, authenticated;
