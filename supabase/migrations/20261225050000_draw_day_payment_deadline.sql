-- Keep active reservations valid until 10:00 p.m. Colombia time on draw day.
-- The deadline follows raffle_settings.draw_date so administrator date changes stay aligned.
create or replace function public.reserve_raffle_ticket(
  p_number smallint, p_full_name text, p_phone text, p_privacy_consent boolean
)
returns table(success boolean, ticket_number smallint, reservation_expires_at timestamptz)
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_participant_id uuid;
  v_expires_at timestamptz;
  v_price bigint;
  v_draw_date date;
begin
  if p_number is null or p_number < 0 or p_number > 99 then raise exception 'Número inválido'; end if;
  if p_privacy_consent is distinct from true then raise exception 'Se requiere consentimiento de tratamiento de datos'; end if;
  if p_full_name is null or length(trim(p_full_name)) not between 2 and 120 then raise exception 'Nombre inválido'; end if;
  if p_phone is null or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 7 and 15 then raise exception 'Teléfono inválido'; end if;

  select ticket_price_cop, draw_date into v_price, v_draw_date
  from public.raffle_settings where singleton = true;
  if v_price is null or v_draw_date is null then raise exception 'La configuración de la rifa no está disponible'; end if;

  v_expires_at := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');
  if now() >= v_expires_at then raise exception 'El plazo de reserva y pago de esta rifa terminó'; end if;

  -- Synchronize legacy active reservations to the current draw-date deadline.
  update public.raffle_tickets
  set expires_at = v_expires_at, updated_at = now()
  where status = 'reserved' and expires_at is distinct from v_expires_at;

  insert into public.raffle_participants (full_name, phone, privacy_consent_at)
  values (trim(p_full_name), trim(p_phone), now())
  returning id into v_participant_id;

  update public.raffle_tickets
  set status = 'reserved', participant_id = v_participant_id,
      reserved_at = now(), expires_at = v_expires_at, paid_at = null, updated_at = now()
  where number = p_number
    and (status = 'available' or (status = 'reserved' and expires_at <= now()));

  if not found then
    delete from public.raffle_participants where id = v_participant_id;
    return query select false, p_number, null::timestamptz;
    return;
  end if;

  insert into public.raffle_ticket_payments as existing_payment
    (ticket_number, amount_cop, status, payment_method, payment_reference, confirmed_at, confirmed_by)
  values (p_number, v_price, 'pending', null, null, null, null)
  on conflict on constraint raffle_ticket_payments_ticket_number_key do update
    set amount_cop = excluded.amount_cop, status = 'pending',
        payment_method = null, payment_reference = null,
        confirmed_at = null, confirmed_by = null, created_at = now();

  return query select true, p_number, v_expires_at;
end;
$function$;

create or replace function public.admin_mark_ticket_paid(
  p_number smallint, p_admin_user_id uuid
)
returns table(success boolean, ticket_number smallint, paid_at timestamptz)
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_price bigint;
  v_draw_date date;
  v_deadline timestamptz;
  v_status text;
  v_paid_at timestamptz;
begin
  if p_number is null or p_number < 0 or p_number > 99 then raise exception 'Número inválido'; end if;
  if p_admin_user_id is null then raise exception 'Administrador no válido'; end if;

  select ticket_price_cop, draw_date into v_price, v_draw_date
  from public.raffle_settings where singleton = true;
  if v_price is null or v_draw_date is null then raise exception 'Configuración de la rifa no disponible'; end if;
  v_deadline := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');

  select t.status, t.paid_at into v_status, v_paid_at
  from public.raffle_tickets t where t.number = p_number for update;
  if not found then raise exception 'El número no existe'; end if;
  if v_status = 'paid' then return query select true, p_number, v_paid_at; return; end if;
  if now() >= v_deadline then raise exception 'El plazo para confirmar pagos terminó'; end if;
  if v_status <> 'reserved' then raise exception 'El número no tiene un comprador registrado'; end if;

  v_paid_at := now();
  update public.raffle_tickets
  set status = 'paid', paid_at = v_paid_at, expires_at = null, updated_at = now()
  where number = p_number;

  insert into public.raffle_ticket_payments
    (ticket_number, amount_cop, status, payment_method, confirmed_at, confirmed_by)
  values (p_number, v_price, 'confirmed', 'Nequi', v_paid_at, p_admin_user_id)
  on conflict on constraint raffle_ticket_payments_ticket_number_key
  do update set amount_cop = excluded.amount_cop, status = 'confirmed',
    payment_method = 'Nequi', confirmed_at = excluded.confirmed_at,
    confirmed_by = excluded.confirmed_by;

  return query select true, p_number, v_paid_at;
end;
$function$;

-- Extend current reservations without changing participant or payment history.
update public.raffle_tickets t
set expires_at = ((s.draw_date + time '22:00:00') at time zone 'America/Bogota'),
    updated_at = now()
from public.raffle_settings s
where s.singleton = true and t.status = 'reserved';
