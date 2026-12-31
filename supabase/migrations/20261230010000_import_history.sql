-- Bookkeeping for the automated imports. Only the scripts use these tables, with the
-- secret key. Row-level security is on with no policies, so browsers can't read them.

-- One row per attempt for each source, and for the sync from Notion.
create table public.import_runs (
  id bigint generated always as identity primary key,
  source text not null,
  trigger text not null check (trigger in ('schedule', 'manual')),
  run_date date not null, -- the date in New York when it started
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result text check (result in ('succeeded', 'needs_attention', 'failed')), -- null until it finishes
  found integer,
  added integer,
  updated integer,
  flagged integer,
  furthest_date date,
  alerted boolean not null default false,
  details jsonb not null default '{}'::jsonb -- what changed, and any error
);
create index import_runs_source_idx on public.import_runs (source, started_at desc);

-- What each source last said about each event. Comparing against this shows whether a
-- difference in Notion is the source's change or a hand edit, and keeps deleted events
-- from being added again.
create table public.source_events (
  id bigint generated always as identity primary key,
  source text not null,
  source_key text not null, -- identifies the event at its source
  notion_page_id text, -- null when another source already covers the event
  event_date date not null,
  last_seen jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  missed_runs integer not null default 0, -- successful runs in a row without it
  flag text check (flag in ('missing', 'postponed', 'cancelled')),
  page_checked_on date, -- when the event's own page was last opened
  unique (source, source_key)
);

alter table public.import_runs enable row level security;
alter table public.source_events enable row level security;
revoke all on public.import_runs, public.source_events from anon, authenticated;
