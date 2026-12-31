-- Introduce independent raffle editions while preserving the current raffle as edition 1.
-- This migration is intentionally additive for the legacy settings row; application
-- functions are switched to edition_id in the following implementation steps.

create table if not exists public.raffle_editions (
  id uuid primary key default gen_random_uuid(),
  edition_number integer not null unique check (edition_number > 0),
  name text not null check (length(trim(name)) between 2 and 120),
  status text not null default 'draft' check (status in ('draft', 'active', 'closed')),
  organizer_name text not null,
  organizer_phone text not null,
  prize_amount_cop bigint not null check (prize_amount_cop > 0),
  ticket_price_cop bigint not null check (ticket_price_cop > 0),
  draw_date date not null,
  draw_source text not null,
  legal_status text not null default 'pending',
  sales_enabled boolean not null default false,
  appearance_settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  activated_at timestamptz,
  closed_at timestamptz
);

create unique index if not exists raffle_editions_one_active_idx
  on public.raffle_editions ((status)) where status = 'active';

alter table public.raffle_editions enable row level security;
revoke all on table public.raffle_editions from public, anon, authenticated;
grant select, insert, update on table public.raffle_editions to service_role;

-- Copy the live legacy configuration into edition 1. No raffle data is reset.
insert into public.raffle_editions (
  id, edition_number, name, status, organizer_name, organizer_phone,
  prize_amount_cop, ticket_price_cop, draw_date, draw_source,
  legal_status, sales_enabled, appearance_settings, activated_at
)
select
  '11111111-1111-4111-8111-111111111111'::uuid,
  1,
  'Edición 1',
  'active',
  organizer_name,
  organizer_phone,
  prize_amount_cop,
  ticket_price_cop,
  draw_date,
  draw_source,
  legal_status,
  sales_enabled,
  coalesce(appearance_settings, '{}'::jsonb),
  now()
from public.raffle_settings
where singleton = true
on conflict (edition_number) do nothing;

do $$
begin
  if not exists (select 1 from public.raffle_editions where edition_number = 1) then
    raise exception 'No se pudo crear la edición 1: falta la configuración singleton de la rifa';
  end if;
end $$;

alter table public.raffle_participants
  add column if not exists edition_id uuid;
alter table public.raffle_tickets
  add column if not exists edition_id uuid;
alter table public.raffle_ticket_payments
  add column if not exists edition_id uuid;
alter table public.raffle_release_log
  add column if not exists edition_id uuid;
alter table public.raffle_winner
  add column if not exists edition_id uuid;

update public.raffle_participants set edition_id = '11111111-1111-4111-8111-111111111111'::uuid where edition_id is null;
update public.raffle_tickets set edition_id = '11111111-1111-4111-8111-111111111111'::uuid where edition_id is null;
update public.raffle_ticket_payments set edition_id = '11111111-1111-4111-8111-111111111111'::uuid where edition_id is null;
update public.raffle_release_log set edition_id = '11111111-1111-4111-8111-111111111111'::uuid where edition_id is null;
update public.raffle_winner set edition_id = '11111111-1111-4111-8111-111111111111'::uuid where edition_id is null;

alter table public.raffle_participants alter column edition_id set not null;
alter table public.raffle_tickets alter column edition_id set not null;
alter table public.raffle_ticket_payments alter column edition_id set not null;
alter table public.raffle_release_log alter column edition_id set not null;
alter table public.raffle_winner alter column edition_id set not null;

alter table public.raffle_participants
  add constraint raffle_participants_edition_id_fkey
  foreign key (edition_id) references public.raffle_editions(id) on delete restrict;
alter table public.raffle_participants
  add constraint raffle_participants_edition_id_id_key unique (edition_id, id);

alter table public.raffle_tickets
  drop constraint if exists raffle_tickets_participant_id_fkey;
alter table public.raffle_tickets
  add constraint raffle_tickets_participant_edition_fkey
  foreign key (edition_id, participant_id)
  references public.raffle_participants(edition_id, id) on delete restrict;
alter table public.raffle_ticket_payments
  add constraint raffle_ticket_payments_edition_id_fkey
  foreign key (edition_id) references public.raffle_editions(id) on delete restrict;
alter table public.raffle_release_log
  add constraint raffle_release_log_edition_id_fkey
  foreign key (edition_id) references public.raffle_editions(id) on delete restrict;
alter table public.raffle_winner
  add constraint raffle_winner_edition_id_fkey
  foreign key (edition_id) references public.raffle_editions(id) on delete restrict;

-- Ticket numbers become unique within an edition, not globally.
alter table public.raffle_winner
  drop constraint if exists raffle_winner_ticket_number_fkey;
alter table public.raffle_ticket_payments
  drop constraint if exists raffle_ticket_payments_ticket_number_fkey;
alter table public.raffle_ticket_payments
  drop constraint if exists raffle_ticket_payments_ticket_number_key;
alter table public.raffle_tickets
  drop constraint if exists raffle_tickets_pkey;
alter table public.raffle_tickets
  add constraint raffle_tickets_pkey primary key (edition_id, number);

alter table public.raffle_ticket_payments
  add constraint raffle_ticket_payments_ticket_edition_fkey
  foreign key (edition_id, ticket_number)
  references public.raffle_tickets(edition_id, number) on delete restrict;
alter table public.raffle_ticket_payments
  add constraint raffle_ticket_payments_ticket_edition_key
  unique (edition_id, ticket_number);

-- A winner is unique per edition. Keep the legacy singleton column temporarily
-- so old deployed functions remain readable until the function rollout is complete.
alter table public.raffle_winner
  drop constraint if exists raffle_winner_participant_id_fkey;
alter table public.raffle_winner
  add constraint raffle_winner_participant_edition_fkey
  foreign key (edition_id, participant_id)
  references public.raffle_participants(edition_id, id) on delete restrict;
alter table public.raffle_winner
  drop constraint if exists raffle_winner_ticket_number_fkey;
alter table public.raffle_winner
  drop constraint if exists raffle_winner_pkey;
alter table public.raffle_winner
  drop constraint if exists raffle_winner_singleton_check;
alter table public.raffle_winner
  add constraint raffle_winner_pkey primary key (edition_id);
alter table public.raffle_winner alter column singleton drop not null;
alter table public.raffle_winner alter column singleton set default true;
-- A published draw may legitimately have no paid ticket matching the official result.
alter table public.raffle_winner alter column ticket_number drop not null;
alter table public.raffle_winner alter column participant_id drop not null;
alter table public.raffle_winner
  add constraint raffle_winner_ticket_edition_fkey
  foreign key (edition_id, ticket_number)
  references public.raffle_tickets(edition_id, number) on delete restrict;

-- Preserve the old singleton flag on the existing winner row; new code will
-- identify a result by edition_id and will never overwrite a published result.
