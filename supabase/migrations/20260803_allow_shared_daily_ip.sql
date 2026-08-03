-- Allow separate anonymous devices behind the same household, school, office,
-- carrier-grade NAT, or VPN address to complete the daily challenge.
alter table public.daily_completions
  drop constraint if exists daily_completions_challenge_date_ip_hash_key;

-- Keep the IP hash queryable for aggregate abuse monitoring without using it
-- as a player identity or limiting it to one completion per day.
create index if not exists daily_completions_challenge_date_ip_hash_idx
  on public.daily_completions (challenge_date, ip_hash);
