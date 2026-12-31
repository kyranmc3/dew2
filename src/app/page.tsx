import AccountMenu from "@/components/AccountMenu";
import WeekRow from "@/components/WeekRow";
import { isAdmin } from "@/lib/automations/data";
import { createClient } from "@/lib/supabase/server";
import { loadWeekSummaries } from "@/lib/weeks/data";
import { todayInNewYork } from "@/lib/weeks/format";
import { isPast } from "@/lib/weeks/state";

export default async function Home() {
  const today = todayInNewYork();
  const supabase = await createClient();
  // The home page still works without knowing this; the menu just leaves the link out.
  const [weeks, showAutomations] = await Promise.all([loadWeekSummaries(supabase, today), isAdmin(supabase).catch(() => false)]);

  return (
    <div className="wrap page">
      <div className="top">
        <h1 className="heading" style={{ fontSize: 28, fontWeight: 800 }}>dew</h1>
        <AccountMenu showAutomations={showAutomations} />
      </div>
      <div className="weeks">
        {weeks
          .filter(({ week }) => !isPast(week.start, today))
          .map(({ week, events, state }) => (
            <WeekRow key={week.start} week={week} events={events} state={state} today={today} />
          ))}
      </div>
    </div>
  );
}
