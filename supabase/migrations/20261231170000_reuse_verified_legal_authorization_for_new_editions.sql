-- Reuse the existing verified legal authorization for subsequent editions.
-- A new edition inherits the legal status of the latest established edition.
create or replace function public.admin_create_raffle_edition(
  p_name text,
  p_ticket_price_cop bigint,
  p_prize_amount_cop bigint,
  p_draw_date date,
  p_draw_source text
)
returns public.raffle_editions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_base public.raffle_editions%rowtype;
  v_edition public.raffle_editions%rowtype;
  v_next_number integer;
begin
  if p_name is null or length(trim(p_name)) not between 2 and 120 then raise exception 'Nombre de edición inválido'; end if;
  if p_ticket_price_cop is null or p_ticket_price_cop < 1 or p_ticket_price_cop > 100000000 then raise exception 'Precio inválido'; end if;
  if p_prize_amount_cop is null or p_prize_amount_cop < 1 or p_prize_amount_cop > 1000000000 then raise exception 'Premio inválido'; end if;
  if p_draw_date is null or p_draw_date < (now() at time zone 'America/Bogota')::date or p_draw_source is null or length(trim(p_draw_source)) not between 1 and 120 then raise exception 'Datos del sorteo inválidos'; end if;

  perform pg_advisory_xact_lock(hashtext('admin_create_raffle_edition'));
  select * into v_base from public.raffle_editions order by edition_number desc limit 1;
  if not found then raise exception 'No existe una edición base para copiar los datos del organizador'; end if;
  select coalesce(max(edition_number),0)+1 into v_next_number from public.raffle_editions;

  insert into public.raffle_editions (
    edition_number,name,status,organizer_name,organizer_phone,prize_amount_cop,
    ticket_price_cop,draw_date,draw_source,legal_status,sales_enabled,appearance_settings
  ) values (
    v_next_number,trim(p_name),'draft',v_base.organizer_name,v_base.organizer_phone,
    p_prize_amount_cop,p_ticket_price_cop,p_draw_date,trim(p_draw_source),
    case when v_base.legal_status='verified' then 'verified' else 'pending_verification' end,
    false,coalesce(v_base.appearance_settings,'{}'::jsonb)
  ) returning * into v_edition;

  insert into public.raffle_tickets(edition_id,number,status)
  select v_edition.id,n,'available' from generate_series(0,99) as n;

  return v_edition;
end;
$$;

revoke all on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) from public,anon,authenticated;
grant execute on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) to service_role;
