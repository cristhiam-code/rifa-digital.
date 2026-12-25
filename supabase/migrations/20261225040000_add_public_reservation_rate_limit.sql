create table if not exists public.raffle_reservation_rate_limits (
  rate_key text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 1 check (attempts > 0),
  updated_at timestamptz not null default now()
);

alter table public.raffle_reservation_rate_limits enable row level security;
revoke all on table public.raffle_reservation_rate_limits from public, anon, authenticated;
grant all on table public.raffle_reservation_rate_limits to service_role;

create or replace function public.consume_raffle_reservation_rate_limit(
  p_rate_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempts integer;
  v_window_start timestamptz;
begin
  if p_rate_key is null or length(p_rate_key) < 8 or length(p_rate_key) > 128
     or p_limit < 1 or p_limit > 100
     or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'invalid_rate_limit_arguments';
  end if;

  insert into public.raffle_reservation_rate_limits as limits
    (rate_key, window_started_at, attempts, updated_at)
  values
    (p_rate_key, now(), 1, now())
  on conflict (rate_key) do update
    set attempts = case
          when limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
          else limits.attempts + 1
        end,
        window_started_at = case
          when limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
          else limits.window_started_at
        end,
        updated_at = now()
  returning attempts, window_started_at into v_attempts, v_window_start;

  return v_attempts <= p_limit;
end;
$$;

revoke all on function public.consume_raffle_reservation_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_raffle_reservation_rate_limit(text, integer, integer) to service_role;
