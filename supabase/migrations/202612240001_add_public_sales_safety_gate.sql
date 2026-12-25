alter table public.raffle_settings add column if not exists sales_enabled boolean not null default false;
