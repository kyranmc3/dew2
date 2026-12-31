# dew

"Hungryroot for my social life." Each week, a short list of hand-picked things to do in New York, and a quick way to decide on them.

I built dew because good events kept selling out before I got around to choosing, and the options were spread across too many apps. It's a personal tool first: I source events by hand, review each week a few weeks ahead, and commit to what I want to do.

## How it works

1. **Source:** events go into a Notion database, some by hand and some from daily imports. It stays the place they're edited.
2. **Sync:** a daily job copies the next few weeks of events to Postgres and shrinks their posters. Weeks stay open, so new events keep arriving until something is booked.
3. **Review:** answer No, Maybe or Yes on each event on your days, rank your yeses, and commit to at least one. You pick your days in Settings, and can change them for a single week. A week you've saved or skipped keeps the days it had.
4. **Plan:** the saved week shows your plan and backups, tracks whether each commitment is booked or waitlisted, and can add any of it to Google Calendar.
5. **Look back:** from the day after an event you committed to, dew asks if you went. One tap answers it, and a few optional questions capture how it was or what got in the way.

Every answer, rank, booking and attendance change is kept in an append-only log, which will feed a taste profile later.

## Stack

- Next.js and TypeScript, hosted on Vercel
- Supabase for Postgres, Google sign-in and storage
- Row-level security keeps each user's choices to that user
- Notion API for the catalog

## Run it locally

Sign-in is limited to the addresses in `ALLOWED_EMAILS`. You'll need your own Supabase project, with `supabase/migrations` applied and Google sign-in set up. Copy `.env.example` to `.env.local` and fill it in, then:

```bash
npm install
npm run dev
```

On a Mac, keep the repo outside `~/Documents` and `~/Desktop` if those sync to iCloud, because that can make Next.js commands hang.

## Load events from Notion

Add `SUPABASE_SECRET_KEY` and `NOTION_TOKEN` to `.env.local`, then:

```bash
npm run sync
```

This copies every event, Monday to Sunday, for this week and the next 8, along with any new posters. On Sundays it also includes the coming week, so it covers one extra week that day. It's safe to run again, and it only touches the catalog, never anyone's choices. In production, a daily job runs it after the imports below.

## Import events automatically

Five sources update themselves:

| Source | Read from | When |
| --- | --- | --- |
| The Black Linkup | The feed behind its calendar | Daily |
| Baby's All Right | Its ticket pages | Daily |
| Lectures on Tap | The Eventbrite pages its site links to | Weekly and monthly |
| The Moth | Its New York listing | Weekly and monthly |
| Recess Grove | The feed behind its calendar | Weekly and monthly |

The last three post a month at a time. From the 18th, dew looks for next month once a day until it finds enough events, up to five times. A check every Monday keeps sold-out status and late additions current. The rules are in `src/lib/automations/schedule.ts`.

To run one by hand:

```bash
npm run import -- black-linkup
npm run import -- recess-grove --write
npm run sync
```

Without `--write`, it only previews. `NOTION_TOKEN` needs permission to insert and update content.

- **Edits in Notion win.** dew remembers what each source last said, so it only copies a change when nobody has edited that detail by hand. Events deleted in Notion aren't added again.
- **Nothing is deleted.** Events that a source drops, postpones or cancels are flagged in the run history.
- **It's gentle.** Pages open one at a time, sold-out talks aren't opened again, and if Baby's shows a waiting room, its show pages are left alone until the next day. Every source is checked on Mondays, and a failed check gets up to two more tries that week, a day apart. Lectures on Tap, The Moth and Recess Grove also look for next month's events from the 18th. The rules are in `src/lib/automations/schedule.ts`.

`.github/workflows/sync.yml` runs the imports that are due and then the sync, twice a day. The second run only does what hasn't succeeded yet, because GitHub can start scheduled jobs late or skip them. Each attempt is saved in the `import_runs` table, and the Automations page shows each source's status, last run, last updates and next run. Only accounts in the `admins` table can open it. Add yours in the Supabase dashboard. When something needs attention, the job fails on purpose, which makes GitHub send an email. None of these sources offers an official API, so an import stops if the format changes.

## The morning-after email

At 10 AM New York time, dew emails you about yesterday's committed events and asks whether you went. The buttons open that event in dew, which saves the answer once you're signed in.

| Piece | Where |
| --- | --- |
| Which events are due, and the schedule | The two `went_email` migrations in `supabase/migrations` |
| What the email says, and sending it | `supabase/functions/went-email` |
| The page it opens | `src/app/went/[eventId]` |

To set it up in your own project:

1. Apply the `went_emails` migration and deploy the function. It checks its own key, so turn off JWT verification.
2. Create a sending-only API key in [Resend](https://resend.com) and add it in Supabase under Edge Functions > Secrets as `RESEND_API_KEY`. Without a domain of your own, Resend only delivers to the address on your Resend account. With one, set `EMAIL_FROM` too.
3. Save your two addresses in the SQL editor:

```sql
select vault.create_secret('https://your-project-ref.supabase.co', 'project_url');
select vault.create_secret('https://your-app.example.com', 'app_url');
```

4. Send yourself a test with `select public.send_went_emails('<event id>');`, using an event you've committed to. Tests aren't recorded.
5. Apply the `went_email_schedule` migration to start it.

If sending fails, it tries again the next morning, up to 3 days after the event.

## Test

```bash
npm test
```

`e2e/run.mjs` also drives Chrome through a local build against a real Supabase project, using a temporary account that it removes afterward. Its header has the commands.
