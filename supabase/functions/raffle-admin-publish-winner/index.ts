import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN_EMAIL = "cristhiam.code@gmail.com";
const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-gmq3lqt6q-drosalud.vercel.app",
]);

function isAllowedOrigin(origin: string | null) {
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  return /^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin);
}
function cors(origin: string | null) {
  const allowed = isAllowedOrigin(origin) ? origin! : "https://rifa-digital-drosalud.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}
function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: cors(origin) });
}
function publicName(value: string | null) {
  const parts = (value || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return parts[0] + " " + parts[1].charAt(0).toUpperCase() + ".";
  return parts[0] || null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!isAllowedOrigin(origin)) return json({ error: "origin_not_allowed" }, 403, origin);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "authentication_required" }, 401, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_configuration_error" }, 500, origin);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || authData.user?.email?.toLowerCase() !== ADMIN_EMAIL) {
    return json({ error: "not_authorized" }, 403, origin);
  }

  let body: { official_result?: unknown };
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400, origin); }
  if (typeof body.official_result !== "string" || !/^\d{2}$/.test(body.official_result)) {
    return json({ error: "invalid_official_result" }, 400, origin);
  }

  const { data, error } = await admin.rpc("admin_publish_raffle_winner", {
    p_official_result: body.official_result,
    p_admin_user_id: authData.user.id,
  });
  if (error) {
    console.error("admin_publish_raffle_winner failed", error);
    const message = error.message || "";
    const code = message.includes("aún no se han cumplido")
      ? "draw_not_reached"
      : message.includes("ya fue publicado")
        ? "winner_already_published"
        : message.includes("inválidos")
          ? "invalid_official_result"
          : "winner_publication_failed";
    return json({ error: code }, 409, origin);
  }

  const result = Array.isArray(data) ? data[0] : data;
  return json({
    success: true,
    winner: {
      ticket_number: result.ticket_number,
      official_result: result.official_result,
      draw_source: result.draw_source,
      published_at: result.published_at,
      no_winner: result.no_winner,
      public_name: publicName(result.participant_name),
    },
  }, 200, origin);
});
