-- For sources that aren't read every day: what kind of run it was, and which try. All three
-- are null for daily runs and for runs started by hand.
alter table public.import_runs
  add column kind text check (kind in ('monthly', 'weekly')),
  add column target_month date check (extract(day from target_month) = 1), -- the month a monthly run is looking for
  add column attempt smallint check (attempt between 1 and 5),
  add constraint import_runs_monthly_check check ((kind is not distinct from 'monthly') = (target_month is not null) and (target_month is null) = (attempt is null));
