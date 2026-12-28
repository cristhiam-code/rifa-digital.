-- Permite al administrador liberar una reserva sin pagar, dejando registro.
create table if not exists public.raffle_release_log (
  id bigint generated always as identity primary key,
  order_id uuid not null,
  ticket_numbers smallint[] not null,
  released_by uuid not null,
  released_at timestamptz not null default now()
);
alter table public.raffle_release_log enable row level security;
revoke all on table public.raffle_release_log from public, anon, authenticated;

create or replace function public.admin_release_order(p_order_id uuid, p_admin_user_id uuid)
returns smallint[]
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_participant_id uuid;
  v_numbers smallint[];
begin
  if p_order_id is null or p_admin_user_id is null then raise exception 'Orden o administrador no válido'; end if;
  select id into v_participant_id from public.raffle_participants where order_id = p_order_id;
  if not found then raise exception 'La compra no existe'; end if;

  perform 1 from public.raffle_tickets where participant_id = v_participant_id order by number for update;
  select array_agg(number order by number) into v_numbers
  from public.raffle_tickets where participant_id = v_participant_id;
  if v_numbers is null then raise exception 'La compra no tiene números'; end if;
  if exists (select 1 from public.raffle_tickets where participant_id = v_participant_id and status <> 'reserved') then
    raise exception 'Solo se pueden liberar reservas sin pagar';
  end if;

  delete from public.raffle_ticket_payments where ticket_number = any(v_numbers) and status = 'pending';
  update public.raffle_tickets
  set status = 'available', participant_id = null, reserved_at = null,
      expires_at = null, paid_at = null, updated_at = now()
  where number = any(v_numbers);
  insert into public.raffle_release_log (order_id, ticket_numbers, released_by)
  values (p_order_id, v_numbers, p_admin_user_id);
  return v_numbers;
end;
$function$;

revoke all on function public.admin_release_order(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_release_order(uuid, uuid) to service_role;
