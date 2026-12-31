import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://rifa-digital-drosalud.vercel.app","https://rifa-digital-kappa.vercel.app","https://rifa-digital-git-main-drosalud.vercel.app"]);
function headers(origin:string|null){const allowed=origin&&(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin))?origin:"https://rifa-digital-drosalud.vercel.app";return {"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"GET, OPTIONS","Vary":"Origin","Content-Type":"application/json","Cache-Control":"no-store, max-age=0"}}
function json(body:unknown,status:number,origin:string|null){return new Response(JSON.stringify(body),{status,headers:headers(origin)})}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:headers(origin)});
 if(req.method!=="GET")return json({error:"method_not_allowed"},405,origin);
 if(origin&&!(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin)))return json({error:"origin_not_allowed"},403,origin);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return json({error:"server_configuration_error"},500,origin);
 const admin=createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false}});
 const {data:edition,error:editionError}=await admin.from("raffle_editions").select("id,edition_number,name,status,organizer_name,organizer_phone,prize_amount_cop,ticket_price_cop,draw_date,draw_source,legal_status,sales_enabled,appearance_settings").eq("status","active").maybeSingle();
 if(editionError||!edition)return json({error:"active_edition_unavailable"},503,origin);
 const {data:tickets,error:ticketsError}=await admin.from("raffle_tickets").select("number,status,expires_at").eq("edition_id",edition.id).order("number",{ascending:true});
 if(ticketsError||!tickets)return json({error:"ticket_inventory_unavailable"},503,origin);
 const now=Date.now(),deadline=new Date(`${edition.draw_date}T22:00:00-05:00`),beforeDeadline=now<deadline.getTime();
 const publicTickets=tickets.map(ticket=>({number:ticket.number,status:ticket.status==="reserved"&&!beforeDeadline?"available":ticket.status}));
 const reservationsEnabled=edition.legal_status==="verified"&&edition.sales_enabled===true&&beforeDeadline;
 const {data:winner,error:winnerError}=await admin.from("raffle_winner").select("ticket_number,official_result,draw_source,published_at,participant:raffle_participants(full_name)").eq("edition_id",edition.id).maybeSingle();
 if(winnerError)return json({error:"winner_unavailable"},503,origin);
 return json({
  edition:{id:edition.id,number:edition.edition_number,name:edition.name},
  winner:winner?{number:winner.ticket_number,official_result:winner.official_result,draw_source:winner.draw_source,published_at:winner.published_at,full_name:winner.participant?.full_name??null,no_winner:winner.ticket_number===null}:null,
  raffle:{organizer_name:edition.organizer_name,organizer_phone:edition.organizer_phone,prize_amount_cop:edition.prize_amount_cop,ticket_price_cop:edition.ticket_price_cop,draw_date:edition.draw_date,draw_source:edition.draw_source,appearance_settings:edition.appearance_settings},
  tickets:publicTickets,reservations_enabled:reservationsEnabled
 },200,origin);
});
