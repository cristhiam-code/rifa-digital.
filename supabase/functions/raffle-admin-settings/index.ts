import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-git-feat-admin-raffle-settings-drosalud.vercel.app",
  "https://rifa-digital-ntakl8rwf-drosalud.vercel.app",
  "https://rifa-digital-d0ojo3mtp-drosalud.vercel.app",
]);
function isAllowedOrigin(origin: string | null) {
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && /^rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(url.hostname);
  } catch { return false; }
}
function cors(origin: string | null) {
  const allowed = isAllowedOrigin(origin) ? origin! : "https://rifa-digital-drosalud.vercel.app";
  return { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Content-Type": "application/json" };
}
function bogotaDateISO(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: cors(origin) });
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!isAllowedOrigin(origin)) return json({ error: "origin_not_allowed" }, 403, origin);
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return json({ error: "authentication_required" }, 401, origin);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_configuration_error" }, 500, origin);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const email = authData.user?.email?.toLowerCase();
  if (authError || email !== "cristhiam.code@gmail.com") return json({ error: "not_authorized" }, 403, origin);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400, origin); }

  const ticketPrice = body.ticket_price_cop;
  const prizeAmount = body.prize_amount_cop;
  const drawDate = body.draw_date;
  const drawSource = typeof body.draw_source === "string" ? body.draw_source.trim() : "";
  const organizerName = typeof body.organizer_name === "string" ? body.organizer_name.trim() : "";
  const organizerPhone = typeof body.organizer_phone === "string" ? body.organizer_phone.trim() : "";
  const appearance = body.appearance_settings;

  if (!Number.isSafeInteger(ticketPrice) || Number(ticketPrice) < 1 || Number(ticketPrice) > 100000000) return json({ error: "invalid_ticket_price" }, 400, origin);
  if (!Number.isSafeInteger(prizeAmount) || Number(prizeAmount) < 1 || Number(prizeAmount) > 1000000000) return json({ error: "invalid_prize_amount" }, 400, origin);
  if (typeof drawDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) return json({ error: "invalid_date_format" }, 400, origin);
  const parsed = new Date(drawDate + "T00:00:00.000Z");
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== drawDate) return json({ error: "invalid_calendar_date" }, 400, origin);
  if (drawDate < bogotaDateISO()) return json({ error: "draw_date_must_not_be_in_the_past" }, 400, origin);
  if (!drawSource || drawSource.length > 120) return json({ error: "invalid_draw_source" }, 400, origin);
  if (organizerName.length < 2 || organizerName.length > 120) return json({ error: "invalid_organizer_name" }, 400, origin);
  if (organizerPhone.replace(/\D/g, "").length < 7 || organizerPhone.length > 20) return json({ error: "invalid_organizer_phone" }, 400, origin);

  if (appearance !== undefined) {
    if (!appearance || typeof appearance !== "object" || !["all", "muted", "available_only"].includes(appearance.visibility)) return json({ error: "invalid_appearance_settings" }, 400, origin);
    const validHex = (v: unknown) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
    for (const state of ["available", "reserved", "paid"]) {
      const color = (appearance as Record<string, any>).colors?.[state];
      if (!color || !validHex(color.background) || !validHex(color.text) || !validHex(color.border)) return json({ error: "invalid_appearance_colors" }, 400, origin);
    }
    if (typeof appearance.palette !== "string" || appearance.palette.length > 40) return json({ error: "invalid_appearance_palette" }, 400, origin);
  }
  const { data: activeEdition, error: activeEditionError } = await admin.from("raffle_editions")
    .select("id,ticket_price_cop")
    .eq("status", "active")
    .maybeSingle();
  if (activeEditionError || !activeEdition) return json({ error: "active_edition_unavailable" }, 409, origin);
  if (Number(ticketPrice) !== activeEdition.ticket_price_cop) {
    const { count, error: ticketStateError } = await admin.from("raffle_tickets")
      .select("number", { count: "exact", head: true })
      .eq("edition_id", activeEdition.id)
      .in("status", ["reserved", "paid"]);
    if (ticketStateError) return json({ error: "ticket_state_unavailable" }, 503, origin);
    if ((count ?? 0) > 0) return json({ error: "ticket_price_locked_after_reservations", message: "No se puede cambiar el precio cuando existen números reservados o pagados." }, 409, origin);
  }

  const update = {
    ticket_price_cop: ticketPrice,
    prize_amount_cop: prizeAmount,
    draw_date: drawDate,
    draw_source: drawSource,
    organizer_name: organizerName,
    organizer_phone: organizerPhone,
    ...(appearance !== undefined ? { appearance_settings: appearance } : {}),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin.from("raffle_editions").update({ ...update }).eq("status", "active").select("ticket_price_cop,prize_amount_cop,draw_date,draw_source,organizer_name,organizer_phone,appearance_settings").single();
  if (error || !data) {
    console.error("raffle settings update failed", error);
    return json({ error: "settings_update_failed" }, 500, origin);
  }
  return json({ success: true, raffle: data }, 200, origin);
});