import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
]);

function headers(origin: string | null) {
  const allowed = origin && allowedOrigins.has(origin) ? origin : "https://rifa-digital-drosalud.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headers(origin) });
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405, origin);
  if (!origin || !allowedOrigins.has(origin)) return json({ error: "origin_not_allowed" }, 403, origin);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "authentication_required" }, 401, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_configuration_error" }, 500, origin);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const email = authData.user?.email?.toLowerCase();
  if (authError || email !== "cristhiam.code@gmail.com") return json({ error: "not_authorized" }, 403, origin);

  const { data, error } = await admin
    .from("raffle_tickets")
    .select("number,status,expires_at,reserved_at,paid_at,participant:raffle_participants(full_name,phone),payment:raffle_ticket_payments(status,amount_cop,confirmed_at)")
    .neq("status", "available")
    .order("number", { ascending: true });

  if (error) {
    console.error("raffle-admin-list query failed", error);
    return json({ error: "participants_unavailable" }, 500, origin);
  }

  const { data: settings, error: settingsError } = await admin
    .from("raffle_settings")
    .select("draw_date")
    .eq("singleton", true)
    .single();
  if (settingsError || !settings) return json({ error: "raffle_settings_unavailable" }, 503, origin);

  const now = Date.now();
  const reservationDeadline = new Date(`${settings.draw_date}T22:00:00-05:00`);
  const deadlineIso = reservationDeadline.toISOString();
  const participants = (data || []).flatMap((ticket: any) => {
    if (!ticket.participant) return [];
    const expired = ticket.status === "reserved" && now >= reservationDeadline.getTime();
    return [{
      number: ticket.number,
      status: ticket.status,
      full_name: ticket.participant.full_name,
      phone: ticket.participant.phone,
      reserved_at: ticket.reserved_at,
      expires_at: ticket.status === "reserved" ? deadlineIso : ticket.expires_at,
      paid_at: ticket.paid_at,
      expired: Boolean(expired),
      payment_status: ticket.payment?.status ?? "pending",
      amount_cop: ticket.payment?.amount_cop ?? 20000,
      confirmed_at: ticket.payment?.confirmed_at ?? null,
    }];
  });

  return json({ participants }, 200, origin);
});