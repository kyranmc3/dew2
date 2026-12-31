-- Starts the morning-after email. Apply this once the event page is live and Resend is set up.

-- Events from before today never get one, so they're marked as already dealt with.
insert into public.went_emails (user_id, event_id)
select p.user_id, p.event_id
from public.plan_entries p
join public.events e on e.id = p.event_id
where e.event_date < (now() at time zone 'America/New_York')::date
on conflict do nothing;

-- 10 AM in New York all year. The database's clock is in UTC, so the job starts at both
-- hours that can be 10 AM there, and only the right one goes on.
select cron.schedule('went-emails', '0 14,15 * * *', $$
  select public.send_went_emails() where extract(hour from now() at time zone 'America/New_York') = 10;
$$);
