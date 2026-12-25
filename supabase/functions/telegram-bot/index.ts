/**
 * SavdoPro 24/7 Cloud Telegram Bot Webhook Edge Function
 * Mijozlar uchun kechayu kunduz (hatto telefon o'chiq bo'lganda ham) darhol javob qaytaradi.
 * Dasturchi: MuzaffarZed
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-telegram-bot-api-secret-token",
};

const CUSTOMER_BOT_KEYBOARD = {
  keyboard: [
    [{ text: "📊 Balans va Qarz" }, { text: "📜 To'liq tarix" }],
    [{ text: "🧾 Xaridlar tarixi" }, { text: "💰 To'lovlar tarixi" }],
  ],
  resize_keyboard: true,
  persistent: true,
};

function fmtMoney(n: number): string {
  const num = Math.round(Number(n || 0));
  return `${num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} so'm`;
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    const uz = new Date(d.getTime() + 5 * 3600 * 1000);
    const pad = (x: number) => String(x).padStart(2, "0");
    return `${uz.getUTCFullYear()}-${pad(uz.getUTCMonth() + 1)}-${pad(uz.getUTCDate())} ${pad(uz.getUTCHours())}:${pad(uz.getUTCMinutes())}`;
  } catch {
    return iso;
  }
}

function normalizeCmd(raw: string): string {
  return raw
    .replace(/\uFE0F/g, "")
    .replace(/[\u200B-\u200D]/g, "")
    .replace(/[‘’`ʻʼ´]/g, "'")
    .trim()
    .toLowerCase();
}

async function sha256Hex(str: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function splitChunks(text: string, maxLen = 3850): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const blocks = trimmed.split(/\n\n+/);
  const chunks: string[] = [];
  let cur = "";
  for (const b of blocks) {
    if (b.length <= maxLen) {
      if (cur && cur.length + 2 + b.length > maxLen) {
        chunks.push(cur);
        cur = b;
      } else {
        cur = cur ? `${cur}\n\n${b}` : b;
      }
    } else {
      if (cur) {
        chunks.push(cur);
        cur = "";
      }
      let lbuf = "";
      for (const line of b.split("\n")) {
        if (lbuf && lbuf.length + 1 + line.length > maxLen) {
          chunks.push(lbuf);
          lbuf = line;
        } else {
          lbuf = lbuf ? `${lbuf}\n${line}` : line;
        }
      }
      if (lbuf) chunks.push(lbuf);
    }
  }
  if (cur) chunks.push(cur);
  if (chunks.length <= 1) return chunks;
  return chunks.map((c, i) => `📄 (${i + 1}/${chunks.length}-qism)\n${c}`);
}

async function sendTelegramChunks(botToken: string, chatId: number, text: string, withKeyboard = true) {
  const chunks = splitChunks(text);
  for (let i = 0; i < chunks.length; i++) {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: chunks[i],
    };
    if (withKeyboard && i === chunks.length - 1) {
      body.reply_markup = CUSTOMER_BOT_KEYBOARD;
    }
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const networkCode = (url.searchParams.get("network") || "savdopro-2026").trim();

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey);

    const { data: botCfg } = await admin
      .from("sp_tg_cloud_bots")
      .select("*")
      .eq("network_code", networkCode)
      .maybeSingle();

    if (!botCfg || !botCfg.bot_token) {
      return new Response(JSON.stringify({ ok: false, error: "Bot not configured" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Webhook maxfiy tokenini tekshirish
    const headerSecret = req.headers.get("x-telegram-bot-api-secret-token") || "";
    if (botCfg.webhook_secret && headerSecret !== botCfg.webhook_secret) {
      return new Response(JSON.stringify({ ok: false, error: "Forbidden secret" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const update = (await req.json()) as {
      callback_query?: {
        id: string;
        from: { id: number; username?: string; first_name?: string };
        message?: { chat: { id: number } };
        data?: string;
      };
      message?: {
        chat: { id: number; username?: string; first_name?: string };
        from?: { first_name?: string; username?: string };
        text?: string;
      };
      edited_message?: {
        chat: { id: number; username?: string; first_name?: string };
        from?: { first_name?: string; username?: string };
        text?: string;
      };
    };

    const botToken = String(botCfg.bot_token).trim();
    const businessName = String(botCfg.business_name || "SavdoPro");

    // 0. Inline tugma orqali profilni almashtirish (relink:<rawToken>)
    if (update.callback_query) {
      const cb = update.callback_query;
      const cbChatId = cb.message?.chat?.id ?? cb.from.id;
      const cbUsername = cb.from.username || null;
      const cbSenderName = cb.from.first_name || "Mijoz";
      const cbData = cb.data || "";

      await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: cb.id }),
      }).catch(() => {});

      if (cbData.startsWith("relink:")) {
        const rawToken = cbData.slice("relink:".length).trim();
        const tokenHash = await sha256Hex(rawToken);
        const { data: pending } = await admin
          .from("sp_tg_cloud_customers")
          .select("*")
          .eq("network_code", networkCode)
          .eq("token_hash", tokenHash)
          .maybeSingle();

        if (!pending || (pending.token_expires_at && new Date(pending.token_expires_at) < new Date())) {
          await sendTelegramChunks(
            botToken,
            cbChatId,
            "⚠️ Almashtirish kodi muddati tugagan yoki topilmadi. Kassirdan yangi QR-kod oling.\n\nDasturchi: MuzaffarZed",
            false
          );
          return new Response(JSON.stringify({ ok: true }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const nowIso = new Date().toISOString();
        await admin
          .from("sp_tg_cloud_customers")
          .update({
            telegram_chat_id: null,
            telegram_username: null,
            link_status: "disconnected",
            updated_at: nowIso,
          })
          .eq("network_code", networkCode)
          .eq("telegram_chat_id", cbChatId)
          .neq("customer_id", pending.customer_id);

        await admin
          .from("sp_tg_cloud_customers")
          .update({
            telegram_chat_id: cbChatId,
            telegram_username: cbUsername,
            link_status: "linked",
            token_hash: null,
            token_expires_at: null,
            linked_at: nowIso,
            updated_at: nowIso,
          })
          .eq("network_code", networkCode)
          .eq("customer_id", pending.customer_id);

        const custName = pending.customer_name || cbSenderName;
        await sendTelegramChunks(
          botToken,
          cbChatId,
          `🔄 Profil muvaffaqiyatli almashtirildi!\n✅ Yangi bog'langan mijoz: ${custName}\n\nEndi barcha cheklar va balans shu mijoz nomiga keladi.\nDasturchi: MuzaffarZed`,
          true
        );
        if (pending.balance_msg) {
          await sendTelegramChunks(botToken, cbChatId, pending.balance_msg, true);
        }
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const msg = update.message || update.edited_message;
    if (!msg || !msg.text) {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const chatId = msg.chat.id;
    const text = msg.text.trim();
    const username = msg.from?.username || msg.chat.username || null;
    const senderName = msg.from?.first_name || msg.chat.first_name || "Mijoz";

    // 1. Deep-link ulanish (/start link_<RAW_TOKEN>)
    if (text.startsWith("/start link_")) {
      const rawToken = text.replace("/start link_", "").trim();
      if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        const { data: pending } = await admin
          .from("sp_tg_cloud_customers")
          .select("*")
          .eq("network_code", networkCode)
          .eq("token_hash", tokenHash)
          .maybeSingle();

        if (!pending) {
          await sendTelegramChunks(
            botToken,
            chatId,
            "⚠️ Bog'lanish kodi topilmadi yoki muddati o'tgan. Kassirdan yangi QR-kod so'rang.\n\nDasturchi: MuzaffarZed",
            false
          );
          return new Response(JSON.stringify({ ok: true }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (pending.token_expires_at && new Date(pending.token_expires_at) < new Date()) {
          await sendTelegramChunks(
            botToken,
            chatId,
            "⚠️ Ulanish havolasi muddati tugagan (24 soat). Kassirdan yangi QR-kod oling.\n\nDasturchi: MuzaffarZed",
            false
          );
          return new Response(JSON.stringify({ ok: true }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Shu chatId boshqa mijozga ulangan bo'lsa — qaysi mijozga ulanganini ko'rsatish + 1 bosishda almashtirish tugmasi
        const { data: existingOwner } = await admin
          .from("sp_tg_cloud_customers")
          .select("customer_id, customer_name")
          .eq("network_code", networkCode)
          .eq("telegram_chat_id", chatId)
          .eq("link_status", "linked")
          .neq("customer_id", pending.customer_id)
          .maybeSingle();

        if (existingOwner) {
          let prevName = existingOwner.customer_name || "";
          let prevPhone = "";
          if (!prevName) {
            const { data: syncPrev } = await admin
              .from("sp_sync_customers")
              .select("name, phone")
              .eq("network_code", networkCode)
              .eq("id", existingOwner.customer_id)
              .maybeSingle();
            prevName = syncPrev?.name || `Mijoz #${String(existingOwner.customer_id).slice(0, 6)}`;
            prevPhone = syncPrev?.phone || "";
          }
          const nextName = pending.customer_name || "Yangi mijoz";
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: chatId,
              text: [
                `⚠️ Sizning Telegram hisobingiz avval boshqa mijozga bog'langan:`,
                ``,
                `👤 Avvalgi mijoz: ${prevName}${prevPhone ? ` (${prevPhone})` : ""}`,
                `➡️ Yangi mijoz: ${nextName}`,
                ``,
                `Agar eski mijozdan uzib, "${nextName}" profiliga o'tkazmoqchi bo'lsangiz — pastdagi tugmani bosing 👇`,
                ``,
                `Dasturchi: MuzaffarZed`,
              ].join("\n"),
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: `🔄 Eskisidan uzib, "${nextName}" ga ulash`,
                      callback_data: `relink:${rawToken}`,
                    },
                  ],
                ],
              },
            }),
          });
          return new Response(JSON.stringify({ ok: true }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const nowIso = new Date().toISOString();
        await admin
          .from("sp_tg_cloud_customers")
          .update({
            telegram_chat_id: chatId,
            telegram_username: username,
            link_status: "linked",
            token_hash: null,
            token_expires_at: null,
            linked_at: nowIso,
            updated_at: nowIso,
          })
          .eq("network_code", networkCode)
          .eq("customer_id", pending.customer_id);

        const custName = pending.customer_name || senderName;
        const welcomeReply = [
          `✅ Assalomu alaykum, hurmatli ${custName}!`,
          ``,
          `Sizning Telegram hisobingiz ${businessName} tizimiga 24/7 bulutli botga muvaffaqiyatli bog'landi! 🎉`,
          ``,
          `👇 Pastdagi tugmalar orqali istalgan payt butun xarid va to'lovlar tarixingizni ko'rishingiz mumkin.`,
          `Dasturchi: MuzaffarZed`,
        ].join("\n");

        await sendTelegramChunks(botToken, chatId, welcomeReply, true);
        if (pending.balance_msg) {
          await sendTelegramChunks(botToken, chatId, pending.balance_msg, true);
        }
        return new Response(JSON.stringify({ ok: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 2. Bog'langan mijozni topish
    const { data: cust } = await admin
      .from("sp_tg_cloud_customers")
      .select("*")
      .eq("network_code", networkCode)
      .eq("telegram_chat_id", chatId)
      .eq("link_status", "linked")
      .maybeSingle();

    if (!cust) {
      await sendTelegramChunks(
        botToken,
        chatId,
        `Assalomu alaykum!\nSizning Telegram hisobingiz hali ${businessName} do'kon tizimiga ulanmagan.\n\nHisobingizni ulash uchun do'kon kassasida ko'rsatilgan QR-kodni skanerlang.\n\nDasturchi: MuzaffarZed`,
        false
      );
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Agar ilova hali tayyor matn yozmagan bo'lsa, sp_sync_sales/sp_sync_payments dan jonli yig'ish fallbacki
    const buildDynamicFallback = async (mode: "balance" | "sales" | "payments" | "history") => {
      const [{ data: syncCust }, { data: salesRows }, { data: payRows }] = await Promise.all([
        admin.from("sp_sync_customers").select("*").eq("network_code", networkCode).eq("id", cust.customer_id).maybeSingle(),
        admin.from("sp_sync_sales").select("*").eq("network_code", networkCode).eq("customer_id", cust.customer_id).neq("status", "rolled_back").order("created_at", { ascending: false }),
        admin.from("sp_sync_payments").select("*").eq("network_code", networkCode).eq("customer_id", cust.customer_id).is("deleted_at", null).order("created_at", { ascending: false }),
      ]);
      const cName = syncCust?.name || cust.customer_name || senderName;
      const sales = salesRows || [];
      const pays = payRows || [];
      const totalPurchased = sales.reduce((s, x) => s + Number(x.total_sale || 0), 0);
      const totalPaidSale = sales.reduce((s, x) => s + Number(x.amount_paid || 0), 0);
      const totalDebtPays = pays.reduce((s, x) => s + Number(x.amount || 0), 0);
      const bal = Number(syncCust?.opening_balance || 0) + sales.reduce((s, x) => s + Number(x.remaining_debt || 0), 0) - totalDebtPays;

      if (mode === "balance") {
        return [
          `📊 ${businessName} — SHAXSIY HISOB VA QARZ`,
          ``,
          `Hurmatli ${cName}!`,
          `💰 Joriy hisob: ${fmtMoney(Math.abs(bal))} ${bal > 0 ? "(qarz)" : bal < 0 ? "(avans)" : "(qarzsiz)"}`,
          `• Xaridlar: ${sales.length} ta — ${fmtMoney(totalPurchased)}`,
          `• Kassada to'langan: ${fmtMoney(totalPaidSale)}`,
          `• Eski qarzdan to'lovlar: ${pays.length} ta — ${fmtMoney(totalDebtPays)}`,
          ``,
          `Dasturchi: MuzaffarZed`,
        ].join("\n");
      }
      const lines = [`📜 ${businessName} — ${cName} (${mode === "payments" ? "TO'LOVLAR" : "TARIX"})`, `💰 Joriy hisob: ${fmtMoney(bal)}`, ``];
      if (mode !== "payments") {
        for (const s of sales.slice(0, 30)) {
          lines.push(`🧾 ${fmtDate(s.created_at)} | Jami: ${fmtMoney(s.total_sale)} | To'landi: ${fmtMoney(s.amount_paid)} | Qarz: ${fmtMoney(s.remaining_debt)}`);
        }
      }
      if (mode !== "sales") {
        for (const p of pays.slice(0, 30)) {
          lines.push(`💰 ${fmtDate(p.created_at)} | Qarz to'lovi: +${fmtMoney(p.amount)} (${p.method})`);
        }
      }
      lines.push(``, `Dasturchi: MuzaffarZed`);
      return lines.join("\n");
    };

    const norm = normalizeCmd(text);
    const isStart = norm === "/start" || norm === "/help" || norm === "/yordam" || norm.startsWith("/start ");
    const isHistory = norm === "/tarix" || norm === "/hisobot" || norm === "/all" || norm.includes("to'liq tarix") || norm.includes("toliq tarix") || norm === "tarix";
    const isBalance = norm === "/balans" || norm === "/qarz" || norm === "/hisob" || norm.includes("balans") || norm === "qarz";
    const isSales = norm === "/xaridlar" || norm === "/sotuvlar" || norm.includes("xaridlar") || norm.includes("sotuvlar");
    const isPayments = norm === "/tolovlar" || norm.includes("to'lovlar") || norm.includes("tolovlar");

    let reply = "";
    if (isStart) {
      reply = [
        `👋 Assalomu alaykum, ${cust.customer_name || senderName}!`,
        ``,
        `${businessName} 24/7 shaxsiy mijoz kabinetiga xush kelibsiz!`,
        `Pastdagi tugmalardan birini tanlang:`,
        `• 📊 Balans va Qarz`,
        `• 📜 To'liq tarix`,
        `• 🧾 Xaridlar tarixi`,
        `• 💰 To'lovlar tarixi`,
        ``,
        `Dasturchi: MuzaffarZed`,
      ].join("\n");
    } else if (isHistory) {
      reply = cust.history_msg || (await buildDynamicFallback("history"));
    } else if (isBalance) {
      reply = cust.balance_msg || (await buildDynamicFallback("balance"));
    } else if (isSales) {
      reply = cust.sales_msg || (await buildDynamicFallback("sales"));
    } else if (isPayments) {
      reply = cust.payments_msg || (await buildDynamicFallback("payments"));
    } else {
      reply = `Buyruq tushunilmadi. Iltimos, pastdagi tugmalardan birini tanlang 👇\n• 📊 Balans va Qarz\n• 📜 To'liq tarix\n• 🧾 Xaridlar tarixi\n• 💰 To'lovlar tarixi`;
    }

    await sendTelegramChunks(botToken, chatId, reply, true);

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
