import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-6c09fegt2-drosalud.vercel.app",
]);

function headers(origin: string | null) {
  const allowed = origin && allowedOrigins.has(origin)
    ? origin
    : "https://rifa-digital-drosalud.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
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
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!origin || !allowedOrigins.has(origin)) return json({ error: "origin_not_allowed" }, 403, origin);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return json({ error: "authentication_required" }, 401, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_configuration_error" }, 500, origin);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const email = authData.user?.email?.toLowerCase();
  if (authError || email !== "cristhiam.code@gmail.com") {
    return json({ error: "not_authorized" }, 403, origin);
  }

  let body: { number?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, origin);
  }

  const number = body.number;
  if (!Number.isInteger(number) || Number(number) < 0 || Number(number) > 99) {
    return json({ error: "invalid_ticket_number" }, 400, origin);
  }

  const { data, error } = await admin.rpc("admin_mark_ticket_paid", {
    p_number: Number(number),
    p_admin_user_id: authData.user.id,
  });
  if (error) {
    console.error("admin_mark_ticket_paid failed", error);
    return json({ error: "ticket_payment_update_failed" }, 500, origin);
  }

  const result = Array.isArray(data) ? data[0] : data;
  return json({
    success: true,
    number: result?.ticket_number ?? Number(number),
    paid_at: result?.paid_at,
  }, 200, origin);
});
