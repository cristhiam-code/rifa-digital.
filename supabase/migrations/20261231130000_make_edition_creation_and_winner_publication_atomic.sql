-- Make edition creation and winner publication atomic.
-- Called only by authenticated Edge Functions using the service role.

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
    'pending_verification',false,coalesce(v_base.appearance_settings,'{}'::jsonb)
  ) returning * into v_edition;

  insert into public.raffle_tickets(edition_id,number,status)
  select v_edition.id,n,'available' from generate_series(0,99) as n;

  return v_edition;
end;
$$;

create or replace function public.admin_publish_raffle_winner(
  p_edition_id uuid,
  p_official_result text,
  p_admin_user_id uuid
)
returns table(
  edition_id uuid,
  ticket_number smallint,
  official_result text,
  draw_source text,
  published_at timestamptz,
  participant_name text,
  no_winner boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_edition public.raffle_editions%rowtype;
  v_ticket public.raffle_tickets%rowtype;
  v_participant_name text;
  v_ticket_number smallint;
  v_published_at timestamptz := now();
begin
  if p_edition_id is null or p_admin_user_id is null or p_official_result is null or p_official_result !~ '^[0-9]{2}
    raise exception 'Datos de publicación inválidos';
  end if;

  select * into v_edition from public.raffle_editions
  where id=p_edition_id and status='active' for update;
  if not found then raise exception 'La edición no está activa'; end if;
  if v_published_at < ((v_edition.draw_date + time '22:00:00') at time zone 'America/Bogota') then
    raise exception 'La fecha y hora del sorteo aún no se han cumplido';
  end if;
  if exists(select 1 from public.raffle_winner where raffle_winner.edition_id=p_edition_id) then
    raise exception 'El resultado de esta edición ya fue publicado';
  end if;

  select t.* into v_ticket
  from public.raffle_tickets t
  join public.raffle_ticket_payments p
    on p.edition_id=t.edition_id and p.ticket_number=t.number
  where t.edition_id=p_edition_id
    and t.number=p_official_result::smallint
    and t.status='paid'
    and t.participant_id is not null
    and t.paid_at is not null
    and p.status='confirmed'
    and p.confirmed_at is not null
  for update of t;

  if found then
    v_ticket_number:=v_ticket.number;
    select full_name into v_participant_name from public.raffle_participants
      where edition_id=p_edition_id and id=v_ticket.participant_id;
  else
    v_ticket_number:=null;
    v_participant_name:=null;
  end if;

  insert into public.raffle_winner(
    singleton,edition_id,ticket_number,participant_id,official_result,
    draw_source,published_by,published_at
  ) values (
    true,p_edition_id,v_ticket_number,
    case when v_ticket_number is null then null else v_ticket.participant_id end,
    p_official_result,v_edition.draw_source,p_admin_user_id,v_published_at
  );

  update public.raffle_editions
    set sales_enabled=false,updated_at=v_published_at
    where id=p_edition_id;

  return query select p_edition_id,v_ticket_number,p_official_result,
    v_edition.draw_source,v_published_at,v_participant_name,(v_ticket_number is null);
end;
$$;

revoke all on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) from public,anon,authenticated;
grant execute on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) to service_role;
revoke all on function public.admin_publish_raffle_winner(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.admin_publish_raffle_winner(uuid,text,uuid) to service_role;
 then
    raise exception 'Datos de publicación inválidos';
  end if;

  select * into v_edition from public.raffle_editions
  where id=p_edition_id and status='active' for update;
  if not found then raise exception 'La edición no está activa'; end if;
  if v_published_at < ((v_edition.draw_date + time '22:00:00') at time zone 'America/Bogota') then
    raise exception 'La fecha y hora del sorteo aún no se han cumplido';
  end if;
  if exists(select 1 from public.raffle_winner where raffle_winner.edition_id=p_edition_id) then
    raise exception 'El resultado de esta edición ya fue publicado';
  end if;

  select t.* into v_ticket
  from public.raffle_tickets t
  join public.raffle_ticket_payments p
    on p.edition_id=t.edition_id and p.ticket_number=t.number
  where t.edition_id=p_edition_id
    and t.number=p_official_result::smallint
    and t.status='paid'
    and t.participant_id is not null
    and t.paid_at is not null
    and p.status='confirmed'
    and p.confirmed_at is not null
  for update of t;

  if found then
    v_ticket_number:=v_ticket.number;
    select full_name into v_participant_name from public.raffle_participants
      where edition_id=p_edition_id and id=v_ticket.participant_id;
  else
    v_ticket_number:=null;
    v_participant_name:=null;
  end if;

  insert into public.raffle_winner(
    singleton,edition_id,ticket_number,participant_id,official_result,
    draw_source,published_by,published_at
  ) values (
    true,p_edition_id,v_ticket_number,
    case when v_ticket_number is null then null else v_ticket.participant_id end,
    p_official_result,v_edition.draw_source,p_admin_user_id,v_published_at
  );

  update public.raffle_editions
    set sales_enabled=false,updated_at=v_published_at
    where id=p_edition_id;

  return query select p_edition_id,v_ticket_number,p_official_result,
    v_edition.draw_source,v_published_at,v_participant_name,(v_ticket_number is null);
end;
$$;

revoke all on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) from public,anon,authenticated;
grant execute on function public.admin_create_raffle_edition(text,bigint,bigint,date,text) to service_role;
revoke all on function public.admin_publish_raffle_winner(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.admin_publish_raffle_winner(uuid,text,uuid) to service_role;
