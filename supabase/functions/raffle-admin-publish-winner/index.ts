import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
]);
const cors = (origin: string | null) => {
  const allowed = origin && (allowedOrigins.has(origin) || /^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin))
    ? origin : "https://rifa-digital-drosalud.vercel.app";
  return { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Content-Type": "application/json" };
};
const json = (body: unknown, status: number, origin: string | null) => new Response(JSON.stringify(body), { status, headers: cors(origin) });

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!origin || !(allowedOrigins.has(origin) || /^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin))) return json({ error: "origin_not_allowed" }, 403, origin);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "authentication_required" }, 401, origin);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server_configuration_error" }, 500, origin);
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || auth.user?.email?.toLowerCase() !== "cristhiam.code@gmail.com") return json({ error: "not_authorized" }, 403, origin);

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "invalid_json" }, 400, origin); }
  const raw = String(payload?.official_result ?? "").trim();
  if (!/^\d{2}$/.test(raw)) return json({ error: "invalid_official_result" }, 400, origin);
  const number = Number(raw);

  const { data: ticket, error: ticketError } = await admin.from("raffle_tickets")
    .select("number,status,participant_id,paid_at,participant:raffle_participants(id,full_name),payment:raffle_ticket_payments(status,confirmed_at)")
    .eq("number", number).maybeSingle();
  if (ticketError) return json({ error: "winner_verification_failed" }, 503, origin);
  if (!ticket || !ticket.participant_id) return json({ error: "ticket_without_participant" }, 409, origin);
  if (ticket.status !== "paid" || ticket.payment?.status !== "confirmed" || !ticket.payment?.confirmed_at || !ticket.paid_at) {
    return json({ error: "ticket_payment_not_confirmed" }, 409, origin);
  }
  const { data: settings, error: settingsError } = await admin.from("raffle_settings").select("draw_source").eq("singleton", true).single();
  if (settingsError || !settings?.draw_source) return json({ error: "raffle_settings_unavailable" }, 503, origin);

  const { data: winner, error } = await admin.from("raffle_winner").upsert({
    singleton: true, ticket_number: number, participant_id: ticket.participant_id,
    official_result: raw, draw_source: settings.draw_source, published_by: auth.user.id, published_at: new Date().toISOString()
  }, { onConflict: "singleton" }).select("ticket_number,official_result,draw_source,published_at,participant:raffle_participants(full_name)").single();
  if (error || !winner) return json({ error: "winner_publish_failed" }, 503, origin);
  return json({ winner }, 200, origin);
});
