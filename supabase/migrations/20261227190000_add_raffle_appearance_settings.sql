alter table public.raffle_settings
  add column if not exists appearance_settings jsonb not null
  default '{"palette":"emerald","visibility":"all","colors":{"available":{"background":"#16A34A","text":"#FFFFFF","border":"#BBF7D0"},"reserved":{"background":"#F59E0B","text":"#172033","border":"#B45309"},"paid":{"background":"#26364D","text":"#E2E8F0","border":"#64748B"}}}'::jsonb;
