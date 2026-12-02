-- ==============================================================================
-- SavdoPro 24/7 Cloud Telegram Bot (Webhook + Edge Function + Customer Ledger Sync)
-- Telefon o'chiq yoki fonda yopiq bo'lsa ham mijoz tugmalariga 24/7 javob berish uchun
-- Dasturchi: MuzaffarZed
-- ==============================================================================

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

-- Xavfsizlik: anon/public to'g'ridan-to'g'ri bot_token yoki mijoz xabarlarini o'qiy olmasin
ALTER TABLE public.sp_tg_cloud_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sp_tg_cloud_customers ENABLE ROW LEVEL SECURITY;

-- 1) Ilovadan bot sozlamasi + mijozlar tarixi keshini bulutga yuklash RPC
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
  item JSONB;
  v_cid TEXT;
  v_chat BIGINT;
  v_status TEXT;
  v_synced INT := 0;
BEGIN
  IF coalesce(trim(p_network_code), '') = '' OR coalesce(trim(p_bot_token), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'network_code or bot_token missing');
  END IF;

  INSERT INTO public.sp_tg_cloud_bots (
    network_code, bot_token, bot_username, business_name, webhook_secret, webhook_enabled, updated_at
  )
  VALUES (
    trim(p_network_code),
    trim(p_bot_token),
    coalesce(nullif(trim(p_bot_username), ''), 'SavdoProBot'),
    coalesce(nullif(trim(p_business_name), ''), 'SavdoPro'),
    trim(p_webhook_secret),
    coalesce(p_webhook_enabled, true),
    now()
  )
  ON CONFLICT (network_code) DO UPDATE SET
    bot_token = EXCLUDED.bot_token,
    bot_username = EXCLUDED.bot_username,
    business_name = EXCLUDED.business_name,
    webhook_secret = CASE WHEN coalesce(trim(EXCLUDED.webhook_secret), '') <> '' THEN EXCLUDED.webhook_secret ELSE public.sp_tg_cloud_bots.webhook_secret END,
    webhook_enabled = EXCLUDED.webhook_enabled,
    updated_at = now();

  IF jsonb_typeof(p_customers) = 'array' THEN
    FOR item IN SELECT * FROM jsonb_array_elements(p_customers)
    LOOP
      v_cid := nullif(trim(item->>'customerId'), '');
      IF v_cid IS NULL THEN CONTINUE; END IF;
      v_chat := NULL;
      IF (item->>'telegramChatId') ~ '^-?\d+$' THEN
        v_chat := (item->>'telegramChatId')::BIGINT;
      END IF;
      v_status := coalesce(nullif(item->>'linkStatus', ''), CASE WHEN v_chat IS NOT NULL THEN 'linked' ELSE 'not_linked' END);

      INSERT INTO public.sp_tg_cloud_customers (
        network_code, customer_id, telegram_chat_id, telegram_username, link_status,
        linked_at, customer_name, balance_msg, sales_msg, payments_msg, history_msg, updated_at
      )
      VALUES (
        trim(p_network_code),
        v_cid,
        v_chat,
        nullif(item->>'telegramUsername', ''),
        v_status,
        CASE WHEN nullif(item->>'linkedAt', '') IS NOT NULL THEN (item->>'linkedAt')::TIMESTAMPTZ ELSE NULL END,
        nullif(item->>'customerName', ''),
        nullif(item->>'balanceMsg', ''),
        nullif(item->>'salesMsg', ''),
        nullif(item->>'paymentsMsg', ''),
        nullif(item->>'historyMsg', ''),
        now()
      )
      ON CONFLICT (network_code, customer_id) DO UPDATE SET
        -- Agar bulutda allaqachon linked bo'lgan bo'lsa, chat_id ni saqlab qolamiz (faqat explicit disconnected bo'lmasa)
        telegram_chat_id = CASE
          WHEN EXCLUDED.link_status = 'disconnected' THEN NULL
          WHEN EXCLUDED.telegram_chat_id IS NOT NULL THEN EXCLUDED.telegram_chat_id
          ELSE public.sp_tg_cloud_customers.telegram_chat_id
        END,
        telegram_username = coalesce(EXCLUDED.telegram_username, public.sp_tg_cloud_customers.telegram_username),
        link_status = CASE
          WHEN EXCLUDED.link_status = 'disconnected' THEN 'disconnected'
          WHEN public.sp_tg_cloud_customers.link_status = 'linked' AND EXCLUDED.link_status = 'not_linked' THEN 'linked'
          ELSE EXCLUDED.link_status
        END,
        linked_at = coalesce(public.sp_tg_cloud_customers.linked_at, EXCLUDED.linked_at),
        customer_name = coalesce(EXCLUDED.customer_name, public.sp_tg_cloud_customers.customer_name),
        balance_msg = coalesce(EXCLUDED.balance_msg, public.sp_tg_cloud_customers.balance_msg),
        sales_msg = coalesce(EXCLUDED.sales_msg, public.sp_tg_cloud_customers.sales_msg),
        payments_msg = coalesce(EXCLUDED.payments_msg, public.sp_tg_cloud_customers.payments_msg),
        history_msg = coalesce(EXCLUDED.history_msg, public.sp_tg_cloud_customers.history_msg),
        updated_at = now();

      v_synced := v_synced + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'synced', v_synced);
END;
$$;

-- 2) QR / Havola tokenini bulutga saqlash (telefon yopilsa ham mijoz /start bosib bog'lanishi uchun)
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

-- 3) Bulutda yangi bog'langan mijozlarni telefonga tortib olish RPC
CREATE OR REPLACE FUNCTION public.sp_tg_pull_links(
  p_network_code TEXT
)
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

GRANT EXECUTE ON FUNCTION public.sp_tg_sync_state(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_tg_save_pending_token(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_tg_pull_links(TEXT) TO anon, authenticated;
