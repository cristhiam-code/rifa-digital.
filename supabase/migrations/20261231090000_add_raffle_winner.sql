-- Persistir una proclamación oficial del ganador, separada de la consulta administrativa.
create table if not exists public.raffle_winner (
  singleton boolean primary key default true check (singleton = true),
  ticket_number smallint not null references public.raffle_tickets(number),
  participant_id uuid not null references public.raffle_participants(id),
  official_result text not null check (official_result ~ '^[0-9]{2}$'),
  draw_source text not null,
  published_by uuid not null,
  published_at timestamptz not null default now()
);

alter table public.raffle_winner enable row level security;
revoke all on table public.raffle_winner from anon, authenticated;
grant select, insert, update, delete on table public.raffle_winner to service_role;
