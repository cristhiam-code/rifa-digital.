-- Persist the official result only after the scheduled draw time.
-- A winning number is recognized only when both ticket and payment are confirmed.
create table public.raffle_winner (
  singleton boolean primary key default true,
  ticket_number smallint,
  participant_id uuid references public.raffle_participants(id) on delete restrict,
  official_result text not null check (official_result ~ '^[0-9]{2}$'),
  draw_source text not null,
  no_winner boolean not null default false,
  published_by uuid not null,
  published_at timestamptz not null default now(),
  constraint raffle_winner_singleton_check check (singleton),
  constraint raffle_winner_state_check check (
    (no_winner = true and ticket_number is null and participant_id is null)
    or
    (no_winner = false and ticket_number is not null and ticket_number between 0 and 99 and participant_id is not null)
  )
);

alter table public.raffle_winner enable row level security;
revoke all on table public.raffle_winner from public, anon, authenticated;
grant select, insert on table public.raffle_winner to service_role;

create or replace function public.admin_publish_raffle_winner(
  p_official_result text,
  p_admin_user_id uuid
)
returns table(
  ticket_number smallint,
  official_result text,
  draw_source text,
  published_at timestamptz,
  participant_name text,
  no_winner boolean
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_draw_date date;
  v_draw_source text;
  v_deadline timestamptz;
  v_ticket_number smallint;
  v_participant_id uuid;
  v_participant_name text;
  v_no_winner boolean := false;
  v_published_at timestamptz := now();
begin
  if p_admin_user_id is null or p_official_result is null or p_official_result !~ '^[0-9]{2}$' then
    raise exception 'Datos de publicación inválidos';
  end if;

  select rs.draw_date, rs.draw_source
    into v_draw_date, v_draw_source
  from public.raffle_settings rs
  where rs.singleton = true
  for update;

  if not found then raise exception 'Configuración de la rifa no disponible'; end if;

  v_deadline := ((v_draw_date + time '22:00:00') at time zone 'America/Bogota');
  if v_published_at < v_deadline then
    raise exception 'La fecha y hora del sorteo aún no se han cumplido';
  end if;

  if exists (select 1 from public.raffle_winner rw where rw.singleton = true) then
    raise exception 'El resultado de esta rifa ya fue publicado';
  end if;

  select t.number, t.participant_id, rp.full_name
    into v_ticket_number, v_participant_id, v_participant_name
  from public.raffle_tickets t
  join public.raffle_participants rp on rp.id = t.participant_id
  join public.raffle_ticket_payments p on p.ticket_number = t.number
  where t.number = p_official_result::smallint
    and t.status = 'paid'
    and t.paid_at is not null
    and p.status = 'confirmed'
    and p.confirmed_at is not null
  for update of t, p;

  if not found then
    v_no_winner := true;
    v_ticket_number := null;
    v_participant_id := null;
    v_participant_name := null;
  end if;

  insert into public.raffle_winner (
    singleton, ticket_number, participant_id, official_result,
    draw_source, no_winner, published_by, published_at
  ) values (
    true, v_ticket_number, v_participant_id, p_official_result,
    v_draw_source, v_no_winner, p_admin_user_id, v_published_at
  );

  return query select v_ticket_number, p_official_result, v_draw_source,
    v_published_at, v_participant_name, v_no_winner;
end;
$$;

revoke all on function public.admin_publish_raffle_winner(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_publish_raffle_winner(text, uuid) to service_role;
