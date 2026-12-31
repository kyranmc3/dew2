-- The morning-after email. A daily job asks what's due and calls the went-email function,
-- which sends it through Resend. The job itself is in the next migration.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Which events were already emailed about. Only the function uses this.
create table public.went_emails (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id text not null references public.events (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index went_emails_event_id_idx on public.went_emails (event_id);
alter table public.went_emails enable row level security;
revoke all on public.went_emails from anon, authenticated;

-- A random key that only the database and the function know.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'went_email_key');

create function public.is_went_email_key(candidate text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'went_email_key' and decrypted_secret = candidate);
$$;

-- One row per person and day: committed events from the last 3 days that haven't been logged
-- or emailed about, outside skipped weeks. The extra days are for mornings when sending
-- failed. With test_event, it's that event alone, whatever its state.
create function public.went_emails_due(
  today date default (now() at time zone 'America/New_York')::date,
  test_event text default null
) returns table (user_id uuid, email text, event_date date, days_ago integer, events jsonb)
language sql stable security definer set search_path = '' as $$
  select p.user_id, u.email::text, e.event_date, case when test_event is null then today - e.event_date else 1 end,
    jsonb_agg(jsonb_build_object(
      'id', e.id, 'name', e.name, 'start_time', e.start_time, 'end_time', e.end_time,
      'place', concat_ws(', ', nullif(e.venue, ''), nullif(e.neighborhood, '')),
      'poster', (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/storage/v1/object/public/posters/' || e.poster_path
    ) order by e.start_time nulls last, e.name)
  from public.plan_entries p
  join public.events e on e.id = p.event_id
  join auth.users u on u.id = p.user_id
  where case when test_event is not null then e.id = test_event else
    e.event_date between today - 3 and today - 1
    and not exists (select 1 from public.attendance a where a.user_id = p.user_id and a.event_id = p.event_id)
    and not exists (select 1 from public.went_emails s where s.user_id = p.user_id and s.event_id = p.event_id)
    and not exists (
      select 1 from public.week_states w
      where w.user_id = p.user_id and w.week_start = date_trunc('week', e.event_date)::date and w.is_skipped
    )
  end
  group by p.user_id, u.email, e.event_date
  order by e.event_date;
$$;

-- Calls the function, but only when something is due. The two settings it needs are in the
-- vault, because they're different for every project.
create function public.send_went_emails(test_event text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  setting jsonb := (select jsonb_object_agg(name, decrypted_secret) from vault.decrypted_secrets where name in ('project_url', 'app_url', 'went_email_key'));
begin
  if test_event is null and not exists (select 1 from public.went_emails_due()) then return null; end if;
  if setting ->> 'project_url' is null or setting ->> 'app_url' is null then
    raise exception 'Add project_url and app_url to the vault first';
  end if;
  return net.http_post(
    url := (setting ->> 'project_url') || '/functions/v1/went-email',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-key', setting ->> 'went_email_key'),
    body := jsonb_build_object('app_url', setting ->> 'app_url', 'test_event', test_event),
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function public.is_went_email_key(text), public.went_emails_due(date, text), public.send_went_emails(text) from public, anon, authenticated;
grant execute on function public.is_went_email_key(text), public.went_emails_due(date, text) to service_role;
