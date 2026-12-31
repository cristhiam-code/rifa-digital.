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

  const { data: edition, error: editionError } = await admin.from("raffle_editions")
    .select("id").eq("status", "active").maybeSingle();
  if (editionError || !edition) return json({ error: "active_edition_unavailable" }, 503, origin);

  const { data, error } = await admin.rpc("admin_publish_raffle_winner", {
    p_edition_id: edition.id,
    p_official_result: raw,
    p_admin_user_id: auth.user.id,
  });
  if (error) {
    console.error("atomic winner publication failed", error);
    const message = error.message || "";
    if (message.includes("ya fue publicado")) return json({ error: "winner_already_published" }, 409, origin);
    if (message.includes("aún no se han cumplido")) return json({ error: "draw_date_not_reached" }, 409, origin);
    return json({ error: "winner_publish_failed" }, 503, origin);
  }
  const winner = Array.isArray(data) ? data[0] : data;
  if (!winner) return json({ error: "winner_publish_failed" }, 503, origin);
  return json({ winner: {
    number: winner.ticket_number,
    official_result: winner.official_result,
    draw_source: winner.draw_source,
    published_at: winner.published_at,
    full_name: winner.participant_name,
    no_winner: winner.no_winner,
  } }, 200, origin);
});
