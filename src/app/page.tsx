import AccountMenu from "@/components/AccountMenu";
import AttendanceProvider, { ToLogLink } from "@/components/Attendance";
import WeekRow from "@/components/WeekRow";
import { loadLogs } from "@/lib/attendance/data";
import { logQueue, nextUp } from "@/lib/attendance/queue";
import { isAdmin } from "@/lib/automations/data";
import { createClient } from "@/lib/supabase/server";
import { loadWeekSummaries } from "@/lib/weeks/data";
import { todayInNewYork } from "@/lib/weeks/format";
import { isPast } from "@/lib/weeks/state";

export default async function Home() {
  const today = todayInNewYork();
  const supabase = await createClient();
  // The home page still works without knowing this; the menu just leaves the link out.
  const [weeks, logs, showAutomations] = await Promise.all([loadWeekSummaries(supabase, today), loadLogs(supabase), isAdmin(supabase).catch(() => false)]);

  return (
    <AttendanceProvider initial={logs} queue={logQueue(weeks, today)} nextUp={nextUp(weeks, today)}>
      <div className="wrap page">
        <div className="top">
          <h1 className="heading" style={{ fontSize: 28, fontWeight: 800 }}>dew</h1>
          <div className="top-right">
            <ToLogLink />
            <AccountMenu showAutomations={showAutomations} />
          </div>
        </div>
        <div className="weeks">
          {weeks
            .filter(({ week }) => !isPast(week.start, today))
            .map(({ week, events, state }) => (
              <WeekRow key={week.start} week={week} events={events} state={state} today={today} />
            ))}
        </div>
      </div>
    </AttendanceProvider>
  );
}
