import type { Metadata } from "next";
import Link from "next/link";
import AttendanceProvider, { ToLogCount } from "@/components/Attendance";
import WeekRow from "@/components/WeekRow";
import { loadLogs } from "@/lib/attendance/data";
import { logQueue } from "@/lib/attendance/queue";
import { createClient } from "@/lib/supabase/server";
import { loadWeekSummaries } from "@/lib/weeks/data";
import { todayInNewYork } from "@/lib/weeks/format";
import { hasChoices, isPast } from "@/lib/weeks/state";

export const metadata: Metadata = { title: "Past Weeks · dew" };

export default async function PastWeeksPage() {
  const today = todayInNewYork();
  const supabase = await createClient();
  const [weeks, logs] = await Promise.all([loadWeekSummaries(supabase, today), loadLogs(supabase)]);
  const past = weeks
    .filter(({ week, state }) => isPast(week.start, today) && (hasChoices(state) || state.skipped))
    .reverse();

  // This week's events are on the home page, so they're left out here.
  return (
    <AttendanceProvider initial={logs} queue={logQueue(weeks, today).filter((q) => q.past)}>
      <div className="wrap page" style={{ gap: 26 }}>
        <Link className="link" href="/">← All weeks</Link>
        <div>
          <h1 className="page-title" style={{ fontSize: 40 }}>Past Weeks</h1>
          <ToLogCount />
        </div>
        {past.length ? (
          <div className="weeks" id="past-weeks">
            {past.map(({ week, events, state }) => (
              <WeekRow key={week.start} week={week} events={events} state={state} today={today} />
            ))}
          </div>
        ) : (
          <p className="muted">No past weeks yet.</p>
        )}
      </div>
    </AttendanceProvider>
  );
}
