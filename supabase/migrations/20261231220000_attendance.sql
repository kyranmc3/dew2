-- Whether someone went to an event they committed to, and how it was. The foreign key means
-- only a committed event can have a row. Everything except went is optional.
create table public.attendance (
  user_id uuid not null default auth.uid(),
  event_id text not null,
  went boolean not null,
  rating smallint check (rating between 1 and 5), -- 5 is Loved it, 1 is Hated it
  again text check (again in ('yes', 'maybe', 'no')),
  company text check (company in ('solo', 'known')),
  met_someone boolean not null default false,
  good text[] not null default '{}' check (good <@ array['topic', 'people', 'venue', 'new', 'price', 'other']),
  bad text[] not null default '{}' check (bad <@ array['topic', 'people', 'venue', 'unexpected', 'price', 'other']),
  reasons text[] not null default '{}'
    check (reasons <@ array['different_event', 'work', 'tired', 'mood', 'plans_changed', 'alone', 'no_entry', 'other']),
  good_other text check (char_length(good_other) <= 200),
  bad_other text check (char_length(bad_other) <= 200),
  reasons_other text check (char_length(reasons_other) <= 200),
  note text check (char_length(note) <= 2000),
  logged_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id),
  foreign key (user_id, event_id) references public.plan_entries (user_id, event_id) on delete cascade,
  -- Only answers to questions that apply are kept.
  check (went or (rating is null and again is null and company is null and not met_someone)),
  check (not went or reasons = '{}'),
  check (good = '{}' or coalesce(rating >= 3, false)),
  check (bad = '{}' or coalesce(rating <= 3, false))
);

alter table public.attendance enable row level security;
revoke all on public.attendance from anon, authenticated;
grant select, insert, update, delete on public.attendance to authenticated;
create policy "Users manage their own attendance" on public.attendance for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.touch_attendance() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Each change joins the permanent history. Typed text stays out, because it saves with
-- every keystroke.
alter table public.response_log drop constraint response_log_kind_check;
alter table public.response_log add constraint response_log_kind_check check (
  kind in ('answer', 'rank', 'commit', 'booking', 'went', 'rating', 'again', 'company', 'met_someone', 'good', 'bad', 'reasons')
);

create function public.log_attendance_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    insert into public.response_log (user_id, event_id, kind, value)
    values (old.user_id, old.event_id, 'went', null);
    return old;
  end if;
  insert into public.response_log (user_id, event_id, kind, value)
  select new.user_id, new.event_id, c.kind, c.after
  from (values
    ('went', case old.went when true then 'yes' when false then 'no' end, case when new.went then 'yes' else 'no' end),
    ('rating', old.rating::text, new.rating::text),
    ('again', old.again, new.again),
    ('company', old.company, new.company),
    ('met_someone', case when old.met_someone then 'yes' end, case when new.met_someone then 'yes' end),
    ('good', nullif(array_to_string(old.good, ','), ''), nullif(array_to_string(new.good, ','), '')),
    ('bad', nullif(array_to_string(old.bad, ','), ''), nullif(array_to_string(new.bad, ','), '')),
    ('reasons', nullif(array_to_string(old.reasons, ','), ''), nullif(array_to_string(new.reasons, ','), ''))
  ) as c (kind, before, after)
  where c.before is distinct from c.after;
  return new;
end;
$$;

revoke execute on function public.touch_attendance() from public, anon, authenticated;
revoke execute on function public.log_attendance_change() from public, anon, authenticated;

create trigger attendance_touch before update on public.attendance
  for each row execute function public.touch_attendance();
create trigger attendance_log after insert or update or delete on public.attendance
  for each row execute function public.log_attendance_change();
