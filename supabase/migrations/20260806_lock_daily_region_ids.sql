-- Persist one authoritative five-region challenge per Eastern calendar date.
-- The first server request for a date inserts the IDs; later deployments read
-- the existing row instead of recalculating a different challenge.
create table if not exists public.daily_challenges (
  challenge_date date primary key,
  region_ids text[] not null check (cardinality(region_ids) = 5),
  selection_version text not null,
  created_at timestamptz not null default now()
);

alter table public.daily_challenges enable row level security;

-- No public policies are intentional. Only the server-side secret/service-role
-- key can create or read daily challenge locks.
