import { withSupabase } from "npm:@supabase/server@1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store, max-age=0",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(
  withSupabase({ auth: "none" }, async (req, ctx) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

    const { data: settings, error: settingsError } = await ctx.supabaseAdmin
      .from("raffle_settings")
      .select("organizer_name, organizer_phone, prize_amount_cop, ticket_price_cop, draw_date, draw_source, legal_status, sales_enabled, appearance_settings")
      .eq("singleton", true)
      .single();

    if (settingsError || !settings) return json({ error: "raffle_settings_unavailable" }, 503);

    const { data: tickets, error: ticketsError } = await ctx.supabaseAdmin
      .from("raffle_tickets")
      .select("number, status, expires_at")
      .order("number", { ascending: true });

    if (ticketsError || !tickets) return json({ error: "ticket_inventory_unavailable" }, 503);

    const now = Date.now();
    const reservationDeadline = new Date(`${settings.draw_date}T22:00:00-05:00`);
    const reservationDeadlineAt = reservationDeadline.toISOString();
    const beforeDeadline = now < reservationDeadline.getTime();
    const publicTickets = tickets.map((ticket) => ({
      number: ticket.number,
      status:
        ticket.status === "reserved" && !beforeDeadline
          ? "available"
          : ticket.status,
    }));

    const reservationsEnabled =
      settings.legal_status === "verified" &&
      settings.sales_enabled === true &&
      beforeDeadline;

    const { data: savedWinner } = await ctx.supabaseAdmin
      .from("raffle_winner")
      .select("ticket_number, official_result, draw_source, published_at, participant:raffle_participants(full_name)")
      .eq("singleton", true)
      .maybeSingle();

    return json({
      winner: savedWinner ? {
        number: savedWinner.ticket_number,
        official_result: savedWinner.official_result,
        draw_source: savedWinner.draw_source,
        published_at: savedWinner.published_at,
        full_name: savedWinner.participant?.full_name ?? "Ganador confirmado",
      } : null,
      raffle: {
        organizer_name: settings.organizer_name,
        organizer_phone: settings.organizer_phone,
        prize_amount_cop: settings.prize_amount_cop,
        ticket_price_cop: settings.ticket_price_cop,
        draw_date: settings.draw_date,
        draw_source: settings.draw_source,
        reservation_deadline_at: reservationDeadlineAt,
        appearance_settings: settings.appearance_settings,
      },
      tickets: publicTickets,
      reservations_enabled: reservationsEnabled,
    });
  }),
);