-- Restrict edition-aware RPCs to trusted Edge Functions using service_role.
revoke all on function public.reserve_raffle_tickets(uuid,smallint[],text,text,boolean) from public, anon, authenticated;
grant execute on function public.reserve_raffle_tickets(uuid,smallint[],text,text,boolean) to service_role;

-- Cover edition-scoped foreign-key lookups and common order/winner access paths.
create index if not exists raffle_release_log_edition_id_idx
  on public.raffle_release_log(edition_id);
create index if not exists raffle_tickets_edition_participant_idx
  on public.raffle_tickets(edition_id, participant_id);
create index if not exists raffle_winner_edition_participant_idx
  on public.raffle_winner(edition_id, participant_id);
create index if not exists raffle_winner_edition_ticket_idx
  on public.raffle_winner(edition_id, ticket_number);
