import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rifa-digital-drosalud.vercel.app",
  "https://rifa-digital-kappa.vercel.app",
  "https://rifa-digital-git-main-drosalud.vercel.app",
  "https://rifa-digital-gmq3lqt6q-drosalud.vercel.app"
]);
function headers(origin: string | null) {
  const allowed = origin && (allowedOrigins.has(origin) || /^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin)) ? origin : "https://rifa-digital-drosalud.vercel.app";
  return {"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Content-Type":"application/json"};
}
function json(body: unknown,status:number,origin:string|null,extraHeaders:Record<string,string>={}) {
  return new Response(JSON.stringify(body),{status,headers:{...headers(origin),...extraHeaders}});
}
async function sha256Hex(value:string) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,"0")).join("");
}
async function consumeRateLimit(admin:ReturnType<typeof createClient>,key:string,limit:number) {
  const {data,error}=await admin.rpc("consume_raffle_reservation_rate_limit",{p_rate_key:key,p_limit:limit,p_window_seconds:600});
  if(error)throw new Error("rate_limit_unavailable");
  return data===true;
}
Deno.serve(async(req:Request)=>{
  const origin=req.headers.get("origin");
  if(req.method==="OPTIONS")return new Response("ok",{headers:headers(origin)});
  if(req.method!=="POST")return json({error:"method_not_allowed"},405,origin);
  if(!origin||!(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin)))return json({error:"origin_not_allowed"},403,origin);
  let body:{numbers?:unknown;number?:unknown;full_name?:unknown;phone?:unknown;privacy_consent?:unknown};
  try{body=await req.json()}catch{return json({error:"invalid_json"},400,origin)}
  const rawNumbers=Array.isArray(body.numbers)?body.numbers:[body.number];
  const numbers=rawNumbers.map(Number);
  const fullName=typeof body.full_name==="string"?body.full_name.trim():"";
  const phone=typeof body.phone==="string"?body.phone.trim():"";
  const digits=phone.replace(/\D/g,"");
  if(numbers.length<1||numbers.length>10||numbers.some(n=>!Number.isInteger(n)||n<0||n>99)||new Set(numbers).size!==numbers.length)return json({error:"invalid_ticket_numbers"},400,origin);
  if(fullName.length<2||fullName.length>120)return json({error:"invalid_full_name"},400,origin);
  if(digits.length<7||digits.length>15)return json({error:"invalid_phone"},400,origin);
  if(body.privacy_consent!==true)return json({error:"privacy_consent_required"},400,origin);
  const supabaseUrl=Deno.env.get("SUPABASE_URL"),serviceRoleKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!supabaseUrl||!serviceRoleKey)return json({error:"server_configuration_error"},500,origin);
  const admin=createClient(supabaseUrl,serviceRoleKey,{auth:{autoRefreshToken:false,persistSession:false}});
  const {data:edition,error:editionError}=await admin.from("raffle_editions")
    .select("id,legal_status,sales_enabled,draw_date").eq("status","active").maybeSingle();
  if(editionError||!edition)return json({error:"active_edition_unavailable"},503,origin);
  if(edition.legal_status!=="verified"||edition.sales_enabled!==true)return json({error:"reservations_not_open"},403,origin);
  const deadline=new Date(`${edition.draw_date}T22:00:00-05:00`);
  if(!edition.draw_date||Number.isNaN(deadline.getTime()))return json({error:"raffle_settings_unavailable"},503,origin);
  if(Date.now()>=deadline.getTime())return json({error:"reservation_deadline_passed"},403,origin);
  const clientIp=req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"";
  try{
    if(clientIp&&!await consumeRateLimit(admin,"ip:"+await sha256Hex(clientIp),12))return json({error:"rate_limit_exceeded",retry_after_seconds:600},429,origin,{"Retry-After":"600"});
    if(!await consumeRateLimit(admin,"phone:"+await sha256Hex(digits),3))return json({error:"rate_limit_exceeded",retry_after_seconds:600},429,origin,{"Retry-After":"600"});
  }catch{return json({error:"reservation_temporarily_unavailable"},503,origin)}
  const {data,error}=await admin.rpc("reserve_raffle_tickets",{p_edition_id:edition.id,p_numbers:numbers,p_full_name:fullName,p_phone:phone,p_privacy_consent:true});
  if(error){console.error("reserve_raffle_tickets failed",error);return json({error:"reservation_failed"},500,origin)}
  const result=Array.isArray(data)?data[0]:data;
  if(!result?.success)return json({error:"tickets_unavailable",unavailable_numbers:numbers},409,origin);
  return json({success:true,order_id:result.order_id,numbers:result.ticket_numbers,reservation_expires_at:result.reservation_expires_at,total_amount_cop:result.total_amount_cop,amount_cop:result.total_amount_cop},200,origin);
});