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
