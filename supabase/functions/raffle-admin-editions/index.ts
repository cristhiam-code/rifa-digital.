import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://rifa-digital-drosalud.vercel.app","https://rifa-digital-kappa.vercel.app","https://rifa-digital-git-main-drosalud.vercel.app"]);
function cors(origin:string|null){const value=origin&&(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin))?origin:"https://rifa-digital-drosalud.vercel.app";return {"Access-Control-Allow-Origin":value,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Vary":"Origin","Content-Type":"application/json"}}
function json(body:unknown,status:number,origin:string|null){return new Response(JSON.stringify(body),{status,headers:cors(origin)})}

Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors(origin)});
 if(!origin||!(allowedOrigins.has(origin)||/^https:\/\/rifa-digital-[a-z0-9-]+-drosalud\.vercel\.app$/.test(origin)))return json({error:"origin_not_allowed"},403,origin);
 if(req.method!=="GET"&&req.method!=="POST")return json({error:"method_not_allowed"},405,origin);
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!token)return json({error:"authentication_required"},401,origin);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return json({error:"server_configuration_error"},500,origin);
 const admin=createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false}});
 const {data:auth,error:authError}=await admin.auth.getUser(token);
 if(authError||auth.user?.email?.toLowerCase()!=="cristhiam.code@gmail.com")return json({error:"not_authorized"},403,origin);

 if(req.method==="GET"){
  const {data,error}=await admin.from("raffle_editions").select("id,edition_number,name,status,draw_date,draw_source,ticket_price_cop,prize_amount_cop,legal_status,sales_enabled,created_at,activated_at,closed_at").order("edition_number",{ascending:false});
  if(error)return json({error:"editions_unavailable"},503,origin);
  return json({editions:data},200,origin);
 }

 let body:any;try{body=await req.json()}catch{return json({error:"invalid_json"},400,origin)}
 const action=body?.action;
 if(action==="create"){
  const name=typeof body.name==="string"?body.name.trim():"";
  const price=body.ticket_price_cop,prize=body.prize_amount_cop,date=body.draw_date,source=typeof body.draw_source==="string"?body.draw_source.trim():"";
  if(name.length<2||name.length>120||!Number.isSafeInteger(price)||price<1||!Number.isSafeInteger(prize)||prize<1||typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!source||source.length>120)return json({error:"invalid_edition_data"},400,origin);
  const parsed=new Date(date+"T00:00:00Z");if(Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)return json({error:"invalid_draw_date"},400,origin);
  const {data:base,error:baseError}=await admin.from("raffle_editions").select("organizer_name,organizer_phone,appearance_settings").order("edition_number",{ascending:false}).limit(1).single();
  if(baseError||!base)return json({error:"active_edition_unavailable"},503,origin);
  const {data:last,error:lastError}=await admin.from("raffle_editions").select("edition_number").order("edition_number",{ascending:false}).limit(1).single();
  if(lastError||!last)return json({error:"edition_sequence_unavailable"},503,origin);
  const {data:edition,error}=await admin.from("raffle_editions").insert({edition_number:last.edition_number+1,name,status:"draft",organizer_name:base.organizer_name,organizer_phone:base.organizer_phone,prize_amount_cop:prize,ticket_price_cop:price,draw_date:date,draw_source:source,legal_status:"pending",sales_enabled:false,appearance_settings:base.appearance_settings}).select().single();
  if(error||!edition)return json({error:"edition_create_failed"},503,origin);
  const tickets=Array.from({length:100},(_,number)=>({edition_id:edition.id,number,status:"available"}));
  const {error:ticketError}=await admin.from("raffle_tickets").insert(tickets);
  if(ticketError){await admin.from("raffle_editions").delete().eq("id",edition.id);return json({error:"edition_inventory_create_failed"},503,origin)}
  return json({edition},201,origin);
 }
 if(action==="activate"||action==="close"){
  if(typeof body.edition_id!=="string")return json({error:"invalid_edition_id"},400,origin);
  if(action==="activate"){
   const {data:edition,error}=await admin.from("raffle_editions").select("id,status").eq("id",body.edition_id).single();
   if(error||!edition||edition.status!=="draft")return json({error:"edition_not_activatable"},409,origin);
   const {data:active}=await admin.from("raffle_editions").select("id").eq("status","active").maybeSingle();
   if(active)return json({error:"another_edition_is_active"},409,origin);
   const {data:inventory,error:inventoryError}=await admin.from("raffle_tickets").select("number").eq("edition_id",body.edition_id);
   if(inventoryError||inventory?.length!==100)return json({error:"edition_inventory_incomplete"},409,origin);
   const {data:updated,error:updateError}=await admin.from("raffle_editions").update({status:"active",activated_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",body.edition_id).eq("status","draft").select().single();
   if(updateError||!updated)return json({error:"edition_activation_failed"},409,origin);
   return json({edition:updated},200,origin);
  }
  const {data:edition,error}=await admin.from("raffle_editions").update({status:"closed",sales_enabled:false,closed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",body.edition_id).eq("status","active").select().single();
  if(error||!edition)return json({error:"edition_close_failed"},409,origin);
  return json({edition},200,origin);
 }
 return json({error:"unsupported_action"},400,origin);
});
