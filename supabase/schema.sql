create table if not exists public.daily_completions (
  id bigint generated always as identity primary key,
  challenge_date date not null,
  device_hash text not null,
  ip_hash text not null,
  results jsonb not null,
  total_score integer not null check (total_score between 0 and 5000),
  completed_at timestamptz not null default now(),
  unique (challenge_date, device_hash)
);

create table if not exists public.daily_challenges (
  challenge_date date primary key,
  region_ids text[] not null check (cardinality(region_ids) = 5),
  selection_version text not null,
  created_at timestamptz not null default now()
);

-- This also upgrades projects created from an older version of this schema.
alter table public.daily_completions
  drop constraint if exists daily_completions_challenge_date_ip_hash_key;

-- IP hashes are retained for aggregate abuse monitoring, but are deliberately
-- non-unique because many legitimate devices can share one public IP address.
create index if not exists daily_completions_challenge_date_ip_hash_idx
  on public.daily_completions (challenge_date, ip_hash);

alter table public.daily_completions enable row level security;
alter table public.daily_challenges enable row level security;

-- No public policies are intentional. Only the server-side service-role key
-- can read or write daily completion records.
