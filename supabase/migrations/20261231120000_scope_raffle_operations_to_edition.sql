-- Edition-aware reservation, payment confirmation and release operations.
-- All three operations validate the edition server-side and scope every ticket/payment query.

create or replace function public.reserve_raffle_tickets(
  p_edition_id uuid,
  p_numbers smallint[],
  p_full_name text,
  p_phone text,
  p_privacy_consent boolean
)
returns table(success boolean, order_id uuid, ticket_numbers smallint[], reservation_expires_at timestamptz, total_amount_cop bigint)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_participant_id uuid; v_order_id uuid; v_expires_at timestamptz;
  v_price bigint; v_draw_date date; v_count integer; v_updated integer;
begin
  if p_edition_id is null then raise exception 'Edición no válida'; end if;
  if p_numbers is null or cardinality(p_numbers) < 1 or cardinality(p_numbers) > 10 then raise exception 'Debe seleccionar entre 1 y 10 números'; end if;
  if exists (select 1 from unnest(p_numbers) n where n is null or n < 0 or n > 99)
     or cardinality(p_numbers) <> (select count(distinct n) from unnest(p_numbers) n) then raise exception 'La selección contiene números inválidos o repetidos'; end if;
  if p_privacy_consent is distinct from true then raise exception 'Se requiere consentimiento de tratamiento de datos'; end if;
  if p_full_name is null or length(trim(p_full_name)) not between 2 and 120 then raise exception 'Nombre inválido'; end if;
  if p_phone is null or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 7 and 15 then raise exception 'Teléfono inválido'; end if;

  select ticket_price_cop, draw_date into v_price, v_draw_date
  from public.raffle_editions where id = p_edition_id and status = 'active'
    and legal_status = 'verified' and sales_enabled = true;
  if v_price is null or v_draw_date is null then raise exception 'Las reservas de esta edición no están abiertas'; end if;
  v_expires_at := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');
  if now() >= v_expires_at then raise exception 'El plazo de reserva y pago de esta rifa terminó'; end if;

  perform 1 from public.raffle_tickets where edition_id = p_edition_id and number = any(p_numbers) order by number for update;
  get diagnostics v_count = row_count;
  if v_count <> cardinality(p_numbers) then return query select false, null::uuid, '{}'::smallint[], null::timestamptz, 0::bigint; return; end if;
  if exists (select 1 from public.raffle_tickets where edition_id = p_edition_id and number = any(p_numbers)
    and not (status = 'available' or (status = 'reserved' and expires_at <= now()))) then
    return query select false, null::uuid, '{}'::smallint[], null::timestamptz, 0::bigint; return;
  end if;

  insert into public.raffle_participants (edition_id, full_name, phone, privacy_consent_at)
  values (p_edition_id, trim(p_full_name), trim(p_phone), now())
  returning id, raffle_participants.order_id into v_participant_id, v_order_id;

  update public.raffle_tickets set status='reserved', participant_id=v_participant_id,
    reserved_at=now(), expires_at=v_expires_at, paid_at=null, updated_at=now()
  where edition_id=p_edition_id and number=any(p_numbers);
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_numbers) then raise exception 'No fue posible reservar todos los números'; end if;

  insert into public.raffle_ticket_payments (edition_id,ticket_number,amount_cop,status)
  select p_edition_id,n,v_price,'pending' from unnest(p_numbers) n
  on conflict (edition_id,ticket_number) do update set amount_cop=excluded.amount_cop,
    status='pending',payment_method=null,payment_reference=null,confirmed_at=null,confirmed_by=null,created_at=now();
  return query select true,v_order_id,p_numbers,v_expires_at,v_price*cardinality(p_numbers);
end;
$$;

create or replace function public.admin_mark_order_paid(p_order_id uuid,p_admin_user_id uuid)
returns table(success boolean,order_id uuid,ticket_numbers smallint[],paid_at timestamptz,total_amount_cop bigint)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_participant_id uuid; v_edition_id uuid; v_draw_date date; v_deadline timestamptz; v_edition_status text;
  v_numbers smallint[]; v_total bigint; v_paid_at timestamptz:=now(); v_updated integer;
begin
  if p_order_id is null or p_admin_user_id is null then raise exception 'Orden o administrador no válido'; end if;
  select id,edition_id into v_participant_id,v_edition_id from public.raffle_participants where order_id=p_order_id;
  if not found then raise exception 'La compra no existe'; end if;
  select draw_date,status into v_draw_date,v_edition_status from public.raffle_editions where id=v_edition_id;
  if v_edition_status <> 'active' then raise exception 'La edición ya no está activa'; end if;
  v_deadline:=((v_draw_date+time '22:00:00') at time zone 'America/Bogota');
  perform 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id order by number for update;
  select array_agg(number order by number) into v_numbers from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id;
  if coalesce(cardinality(v_numbers),0)=0 then raise exception 'La compra no tiene números'; end if;
  if exists(select 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id and status='paid') then
    if exists(select 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id and status<>'paid') then raise exception 'La compra tiene estados inconsistentes; requiere revisión'; end if;
    select coalesce(sum(amount_cop),0) into v_total from public.raffle_ticket_payments where edition_id=v_edition_id and ticket_number=any(v_numbers);
    return query select true,p_order_id,v_numbers,(select max(paid_at) from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id),v_total; return;
  end if;
  if now()>=v_deadline then raise exception 'El plazo para confirmar pagos terminó'; end if;
  if exists(select 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id and status<>'reserved') then raise exception 'Todos los números deben seguir reservados'; end if;
  select coalesce(sum(amount_cop),0) into v_total from public.raffle_ticket_payments where edition_id=v_edition_id and ticket_number=any(v_numbers) and status='pending';
  if v_total<=0 then raise exception 'No se pudo verificar el importe de la compra'; end if;
  update public.raffle_tickets set status='paid',paid_at=v_paid_at,expires_at=null,updated_at=now()
    where edition_id=v_edition_id and participant_id=v_participant_id and status='reserved';
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(v_numbers) then raise exception 'No se pudieron marcar como pagados todos los números'; end if;
  update public.raffle_ticket_payments set status='confirmed',payment_method='Nequi',confirmed_at=v_paid_at,confirmed_by=p_admin_user_id
    where edition_id=v_edition_id and ticket_number=any(v_numbers) and status='pending';
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(v_numbers) then raise exception 'No se pudieron confirmar todos los pagos; operación cancelada'; end if;
  return query select true,p_order_id,v_numbers,v_paid_at,v_total;
end;
$$;

create or replace function public.admin_release_order(p_order_id uuid,p_admin_user_id uuid)
returns smallint[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_participant_id uuid; v_edition_id uuid; v_numbers smallint[];
begin
  if p_order_id is null or p_admin_user_id is null then raise exception 'Orden o administrador no válido'; end if;
  select id,edition_id into v_participant_id,v_edition_id from public.raffle_participants where order_id=p_order_id;
  if not found then raise exception 'La compra no existe'; end if;
  if not exists(select 1 from public.raffle_editions where id=v_edition_id and status='active') then raise exception 'Solo se liberan reservas de la edición activa'; end if;
  perform 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id order by number for update;
  select array_agg(number order by number) into v_numbers from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id;
  if v_numbers is null then raise exception 'La compra no tiene números'; end if;
  if exists(select 1 from public.raffle_tickets where edition_id=v_edition_id and participant_id=v_participant_id and status<>'reserved') then raise exception 'Solo se pueden liberar reservas sin pagar'; end if;
  delete from public.raffle_ticket_payments where edition_id=v_edition_id and ticket_number=any(v_numbers) and status='pending';
  update public.raffle_tickets set status='available',participant_id=null,reserved_at=null,expires_at=null,paid_at=null,updated_at=now()
    where edition_id=v_edition_id and number=any(v_numbers);
  insert into public.raffle_release_log(edition_id,order_id,ticket_numbers,released_by) values(v_edition_id,p_order_id,v_numbers,p_admin_user_id);
  return v_numbers;
end;
$$;

revoke all on function public.reserve_raffle_tickets(uuid,smallint[],text,text,boolean) from public,anon;
grant execute on function public.reserve_raffle_tickets(uuid,smallint[],text,text,boolean) to service_role;
revoke all on function public.admin_mark_order_paid(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_mark_order_paid(uuid,uuid) to service_role;
revoke all on function public.admin_release_order(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_release_order(uuid,uuid) to service_role;
-- Retire public execution of the legacy reservation signature. The Edge Function
-- now calls only the edition-scoped signature.
revoke all on function public.reserve_raffle_tickets(smallint[],text,text,boolean) from public,anon,authenticated;
grant execute on function public.reserve_raffle_tickets(smallint[],text,text,boolean) to service_role;
