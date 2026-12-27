-- Group multiple tickets under one atomic customer order.
alter table public.raffle_participants
  add column if not exists order_id uuid not null default gen_random_uuid();

create unique index if not exists raffle_participants_order_id_key
  on public.raffle_participants(order_id);

create or replace function public.reserve_raffle_tickets(
  p_numbers smallint[], p_full_name text, p_phone text, p_privacy_consent boolean
)
returns table(success boolean, order_id uuid, ticket_numbers smallint[], reservation_expires_at timestamptz, total_amount_cop bigint)
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_participant_id uuid;
  v_order_id uuid;
  v_expires_at timestamptz;
  v_price bigint;
  v_draw_date date;
  v_count integer;
  v_updated integer;
begin
  if p_numbers is null or cardinality(p_numbers) < 1 or cardinality(p_numbers) > 100 then
    raise exception 'Debe seleccionar entre 1 y 100 números';
  end if;
  if exists (select 1 from unnest(p_numbers) n where n is null or n < 0 or n > 99)
     or cardinality(p_numbers) <> (select count(distinct n) from unnest(p_numbers) n) then
    raise exception 'La selección contiene números inválidos o repetidos';
  end if;
  if p_privacy_consent is distinct from true then raise exception 'Se requiere consentimiento de tratamiento de datos'; end if;
  if p_full_name is null or length(trim(p_full_name)) not between 2 and 120 then raise exception 'Nombre inválido'; end if;
  if p_phone is null or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 7 and 15 then raise exception 'Teléfono inválido'; end if;

  select ticket_price_cop, draw_date into v_price, v_draw_date
  from public.raffle_settings where singleton = true;
  if v_price is null or v_draw_date is null then raise exception 'La configuración de la rifa no está disponible'; end if;
  v_expires_at := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');
  if now() >= v_expires_at then raise exception 'El plazo de reserva y pago de esta rifa terminó'; end if;

  -- Lock all requested tickets in numeric order; no partial reservation is possible.
  perform 1 from public.raffle_tickets
  where number = any(p_numbers) order by number for update;
  get diagnostics v_count = row_count;
  if v_count <> cardinality(p_numbers) then
    return query select false, null::uuid, '{}'::smallint[], null::timestamptz, 0::bigint;
    return;
  end if;
  if exists (
    select 1 from public.raffle_tickets
    where number = any(p_numbers)
      and not (status = 'available' or (status = 'reserved' and expires_at <= now()))
  ) then
    return query select false, null::uuid, '{}'::smallint[], null::timestamptz, 0::bigint;
    return;
  end if;

  insert into public.raffle_participants (full_name, phone, privacy_consent_at)
  values (trim(p_full_name), trim(p_phone), now())
  returning id, raffle_participants.order_id into v_participant_id, v_order_id;

  update public.raffle_tickets
  set status = 'reserved', participant_id = v_participant_id,
      reserved_at = now(), expires_at = v_expires_at, paid_at = null, updated_at = now()
  where number = any(p_numbers);
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_numbers) then raise exception 'No fue posible reservar todos los números'; end if;

  insert into public.raffle_ticket_payments
    (ticket_number, amount_cop, status, payment_method, payment_reference, confirmed_at, confirmed_by)
  select n, v_price, 'pending', null, null, null, null from unnest(p_numbers) n
  on conflict on constraint raffle_ticket_payments_ticket_number_key do update
    set amount_cop = excluded.amount_cop, status = 'pending',
        payment_method = null, payment_reference = null,
        confirmed_at = null, confirmed_by = null, created_at = now();

  return query select true, v_order_id, p_numbers, v_expires_at, v_price * cardinality(p_numbers);
end;
$function$;

create or replace function public.admin_mark_order_paid(
  p_order_id uuid, p_admin_user_id uuid
)
returns table(success boolean, order_id uuid, ticket_numbers smallint[], paid_at timestamptz, total_amount_cop bigint)
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_participant_id uuid;
  v_draw_date date;
  v_deadline timestamptz;
  v_numbers smallint[];
  v_total bigint;
  v_paid_at timestamptz := now();
begin
  if p_order_id is null or p_admin_user_id is null then raise exception 'Orden o administrador no válido'; end if;
  select rp.id into v_participant_id from public.raffle_participants rp where rp.order_id = p_order_id;
  if not found then raise exception 'La compra no existe'; end if;
  select rs.draw_date into v_draw_date from public.raffle_settings rs where rs.singleton = true;
  if v_draw_date is null then raise exception 'Configuración de la rifa no disponible'; end if;
  v_deadline := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');

  perform 1 from public.raffle_tickets t
  where t.participant_id = v_participant_id order by t.number for update;
  select array_agg(t.number order by t.number) into v_numbers
  from public.raffle_tickets t where t.participant_id = v_participant_id;
  if coalesce(cardinality(v_numbers),0) = 0 then raise exception 'La compra no tiene números'; end if;
  if exists (select 1 from public.raffle_tickets t where t.participant_id = v_participant_id and t.status = 'paid') then
    if exists (select 1 from public.raffle_tickets t where t.participant_id = v_participant_id and t.status <> 'paid') then
      raise exception 'La compra tiene estados inconsistentes; requiere revisión';
    end if;
    select coalesce(sum(pay.amount_cop),0) into v_total
    from public.raffle_ticket_payments pay where pay.ticket_number = any(v_numbers);
    return query select true, p_order_id, v_numbers,
      (select max(t.paid_at) from public.raffle_tickets t where t.participant_id = v_participant_id), v_total;
    return;
  end if;
  if now() >= v_deadline then raise exception 'El plazo para confirmar pagos terminó'; end if;
  if exists (select 1 from public.raffle_tickets t where t.participant_id = v_participant_id and t.status <> 'reserved') then
    raise exception 'Todos los números de la compra deben seguir reservados';
  end if;
  select coalesce(sum(pay.amount_cop),0) into v_total
  from public.raffle_ticket_payments pay where pay.ticket_number = any(v_numbers) and pay.status = 'pending';
  if v_total <= 0 then raise exception 'No se pudo verificar el importe de la compra'; end if;

  update public.raffle_tickets t
  set status = 'paid', paid_at = v_paid_at, expires_at = null, updated_at = now()
  where t.participant_id = v_participant_id and t.status = 'reserved';
  if not found then raise exception 'No fue posible confirmar todos los números'; end if;

  update public.raffle_ticket_payments pay
  set status = 'confirmed', payment_method = 'Nequi',
      confirmed_at = v_paid_at, confirmed_by = p_admin_user_id
  where pay.ticket_number = any(v_numbers) and pay.status = 'pending';

  return query select true, p_order_id, v_numbers, v_paid_at, v_total;
end;
$function$;

revoke all on function public.reserve_raffle_tickets(smallint[], text, text, boolean) from public, anon, authenticated;
grant execute on function public.reserve_raffle_tickets(smallint[], text, text, boolean) to service_role;
revoke all on function public.admin_mark_order_paid(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_mark_order_paid(uuid, uuid) to service_role;
