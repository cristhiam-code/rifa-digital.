import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-6c09fegt2-drosalud.vercel.app",
]);

function response(body: unknown, status: number, origin: string | null) {
  const allowedOrigin = origin && allowedOrigins.has(origin)
    ? origin
    : "https://rifa-digital-drosalud.vercel.app";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Headers": "apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    },
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return response({ ok: true }, 200, origin);
  if (req.method !== "POST") return response({ error: "method_not_allowed" }, 405, origin);
  if (!origin || !allowedOrigins.has(origin)) {
    return response({ error: "origin_not_allowed" }, 403, origin);
  }

  let body: { setup_token?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return response({ error: "invalid_json" }, 400, origin);
  }

  const setupToken = typeof body.setup_token === "string" ? body.setup_token.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-f0-9]{64}$/.test(setupToken)) {
    return response({ error: "invalid_or_expired_setup_code" }, 401, origin);
  }
  if (password.length < 12 || password.length > 128) {
    return response({ error: "password_too_short" }, 400, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return response({ error: "server_configuration_error" }, 500, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const now = new Date().toISOString();
  const tokenHash = await sha256(setupToken);
  const { data: consumed, error: consumeError } = await admin
    .from("raffle_admin_password_setup_token")
    .update({ consumed_at: now })
    .eq("singleton", true)
    .eq("token_hash", tokenHash)
    .is("consumed_at", null)
    .gt("expires_at", now)
    .select("singleton")
    .maybeSingle();

  if (consumeError) {
    console.error("admin password setup token validation failed", consumeError);
    return response({ error: "setup_unavailable" }, 500, origin);
  }
  if (!consumed) {
    return response({ error: "invalid_or_expired_setup_code" }, 401, origin);
  }

  const { data: users, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  const user = users?.users?.find(
    (candidate) => candidate.email?.toLowerCase() === "cristhiam.code@gmail.com",
  );
  if (listError || !user) {
    console.error("configured admin account could not be verified");
    return response({ error: "admin_account_unavailable" }, 500, origin);
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(user.id, { password });
  if (updateError) {
    console.error("admin password update failed", updateError);
    return response({ error: "password_update_failed" }, 500, origin);
  }

  return response({ success: true }, 200, origin);
});
