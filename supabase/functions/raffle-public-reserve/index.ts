import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-git-feat-public-reservation-flow-drosalud.vercel.app",
  "https://rifa-digital-git-feat-admin-raffle-settings-drosalud.vercel.app",
]);

function headers(origin: string | null) {
  const allowed = origin && allowedOrigins.has(origin) ? origin : "https://rifa-digital-drosalud.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function json(body: unknown, status: number, origin: string | null, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers(origin), ...extraHeaders } });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function consumeRateLimit(admin: ReturnType<typeof createClient>, key: string, limit: number) {
  const { data, error } = await admin.rpc("consume_raffle_reservation_rate_limit", {
    p_rate_key: key,
    p_limit: limit,
    p_window_seconds: 600,
  });
  if (error) {
    console.error("consume_raffle_reservation_rate_limit failed", error);
    throw new Error("rate_limit_unavailable");
  }
  return data === true;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headers(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!origin || !allowedOrigins.has(origin)) return json({ error: "origin_not_allowed" }, 403, origin);

  let body: { number?: unknown; full_name?: unknown; phone?: unknown; privacy_consent?: unknown };
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400, origin); }

  const number = body.number;
  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const digits = phone.replace(/\D/g, "");

  if (!Number.isInteger(number) || Number(number) < 0 || Number(number) > 99) {
    return json({ error: "invalid_ticket_number" }, 400, origin);
  }
  if (fullName.length < 2 || fullName.length > 120) return json({ error: "invalid_full_name" }, 400, origin);
  if (digits.length < 7 || digits.length > 15) return json({ error: "invalid_phone" }, 400, origin);
  if (body.privacy_consent !== true) return json({ error: "privacy_consent_required" }, 400, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_configuration_error" }, 500, origin);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: settings, error: settingsError } = await admin
    .from("raffle_settings")
    .select("legal_status, sales_enabled, ticket_price_cop, draw_date")
    .eq("singleton", true)
    .single();

  if (settingsError || !settings) return json({ error: "raffle_settings_unavailable" }, 503, origin);
  if (settings.legal_status !== "verified" || settings.sales_enabled !== true) {
    return json({ error: "reservations_not_open" }, 403, origin);
  }
  const reservationDeadline = new Date(`${settings.draw_date}T22:00:00-05:00`);
  if (!settings.draw_date || Number.isNaN(reservationDeadline.getTime())) {
    return json({ error: "raffle_settings_unavailable" }, 503, origin);
  }
  if (Date.now() >= reservationDeadline.getTime()) {
    return json({ error: "reservation_deadline_passed" }, 403, origin);
  }

  const clientIp = req.headers.get("cf-connecting-ip")
    || req.headers.get("x-real-ip")
    || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "";

  try {
    if (clientIp) {
      const ipHash = await sha256Hex(clientIp);
      const ipAllowed = await consumeRateLimit(admin, "ip:" + ipHash, 12);
      if (!ipAllowed) return json({ error: "rate_limit_exceeded", retry_after_seconds: 600 }, 429, origin, { "Retry-After": "600" });
    }

    const phoneHash = await sha256Hex(digits);
    const phoneAllowed = await consumeRateLimit(admin, "phone:" + phoneHash, 3);
    if (!phoneAllowed) return json({ error: "rate_limit_exceeded", retry_after_seconds: 600 }, 429, origin, { "Retry-After": "600" });
  } catch {
    return json({ error: "reservation_temporarily_unavailable" }, 503, origin);
  }

  const { data, error } = await admin.rpc("reserve_raffle_ticket", {
    p_number: Number(number),
    p_full_name: fullName,
    p_phone: phone,
    p_privacy_consent: true,
  });

  if (error) {
    console.error("reserve_raffle_ticket failed", error);
    return json({ error: "reservation_failed" }, 500, origin);
  }

  const result = Array.isArray(data) ? data[0] : data;
  if (!result?.success) return json({ error: "ticket_unavailable" }, 409, origin);

  // Read the amount persisted by the atomic reservation RPC, not the earlier settings snapshot.
  const { data: payment, error: paymentError } = await admin
    .from("raffle_ticket_payments")
    .select("amount_cop")
    .eq("ticket_number", Number(result.ticket_number))
    .single();
  if (paymentError || !payment) {
    console.error("reservation payment amount lookup failed", paymentError);
    return json({ error: "reservation_payment_unavailable" }, 503, origin);
  }

  const isProductionProject = supabaseUrl.includes("ajdwwfojfmwcbcctkhgv");
  return json({
    success: true,
    number: result.ticket_number,
    reservation_expires_at: result.reservation_expires_at,
    amount_cop: payment.amount_cop,
    ...(isProductionProject ? {
      payment_method: "Nequi",
      payment_key: "@3112581564",
      payment_phone: "3112581564",
    } : {
      payment_method: null,
      payment_key: null,
      payment_phone: null,
    }),
  }, 200, origin);
});
