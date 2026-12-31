import { createClient } from "npm:@supabase/supabase-js@2";
const allowedOrigins=new Set(["https://rifa-digital-drosalud.vercel.app","https://rifa-digital-kappa.vercel.app","https://rifa-digital-git-main-drosalud.vercel.app","https://rifa-digital-gmq3lqt6q-drosalud.vercel.app"]);
function headers(origin:string|null){const allowed=origin&&(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin))?origin:"https://rifa-digital-drosalud.vercel.app";return {"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"GET, OPTIONS","Vary":"Origin","Content-Type":"application/json"}}
function json(body:unknown,status:number,origin:string|null){return new Response(JSON.stringify(body),{status,headers:headers(origin)})}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:headers(origin)});
 if(req.method!=="GET")return json({error:"method_not_allowed"},405,origin);
 if(!origin||!(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin)))return json({error:"origin_not_allowed"},403,origin);
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!token)return json({error:"authentication_required"},401,origin);
 const supabaseUrl=Deno.env.get("SUPABASE_URL"),serviceRoleKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!supabaseUrl||!serviceRoleKey)return json({error:"server_configuration_error"},500,origin);
 const admin=createClient(supabaseUrl,serviceRoleKey,{auth:{autoRefreshToken:false,persistSession:false}});
 const {data:authData,error:authError}=await admin.auth.getUser(token);
 if(authError||authData.user?.email?.toLowerCase()!=="cristhiam.code@gmail.com")return json({error:"not_authorized"},403,origin);
 const {data:edition, error:editionError}=await admin.from("raffle_editions").select("id,edition_number,name,draw_date,ticket_price_cop").eq("status","active").single();
 if(editionError||!edition)return json({error:"active_edition_unavailable"},503,origin);
 const {data,error}=await admin.from("raffle_tickets").select("number,status,expires_at,reserved_at,paid_at,participant:raffle_participants(id,order_id,full_name,phone),payment:raffle_ticket_payments(status,amount_cop,confirmed_at)").eq("edition_id",edition.id).neq("status","available").order("number",{ascending:true});
 if(error){console.error("raffle-admin-list query failed",error);return json({error:"participants_unavailable"},500,origin)}
 const now=Date.now(),deadline=new Date(`${edition.draw_date}T22:00:00-05:00`),deadlineIso=deadline.toISOString();
 const participants=(data||[]).flatMap((ticket:any)=>{
  if(!ticket.participant)return [];
  const payment=Array.isArray(ticket.payment)?ticket.payment[0]:ticket.payment;
  return [{number:ticket.number,status:ticket.status,participant_id:ticket.participant.id,order_id:ticket.participant.order_id,full_name:ticket.participant.full_name,phone:ticket.participant.phone,reserved_at:ticket.reserved_at,expires_at:ticket.status==="reserved"?deadlineIso:ticket.expires_at,paid_at:ticket.paid_at,expired:ticket.status==="reserved"&&now>=deadline.getTime(),payment_status:payment?.status??"pending",amount_cop:payment?.amount_cop??edition.ticket_price_cop,confirmed_at:payment?.confirmed_at??null}];
 });
 return json({edition:{id:edition.id,number:edition.edition_number,name:edition.name},participants},200,origin);
});