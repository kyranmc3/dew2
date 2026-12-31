-- Who can see the Automations page. Being allowed to sign in isn't enough. Admins are added
-- directly in the database, and nothing here can be changed from the app.
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;
grant select on public.admins, public.import_runs, public.source_events to authenticated;

create policy "Admins read their own entry" on public.admins for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Admins read run history" on public.import_runs for select to authenticated
  using (exists (select 1 from public.admins where user_id = (select auth.uid())));
create policy "Admins read source details" on public.source_events for select to authenticated
  using (exists (select 1 from public.admins where user_id = (select auth.uid())));
