import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AttendanceProvider from "@/components/Attendance";
import LogPage from "@/components/LogPage";
import { loadLogs } from "@/lib/attendance/data";
import { readAnswer } from "@/lib/attendance/link";
import { logQueue, nextUp } from "@/lib/attendance/queue";
import { createClient } from "@/lib/supabase/server";
import { loadWeekSummaries } from "@/lib/weeks/data";
import { todayInNewYork } from "@/lib/weeks/format";

export const metadata: Metadata = { title: "Did you go? · dew" };

// Where the email leads. Loading this page never saves the answer in the link. The browser
// does that once the page opens, so a scanner that follows links can't.
export default async function WentPage({ params, searchParams }: PageProps<"/went/[eventId]">) {
  const [{ eventId }, { answer }] = await Promise.all([params, searchParams]);
  const today = todayInNewYork();
  const supabase = await createClient();
  const [weeks, logs] = await Promise.all([loadWeekSummaries(supabase, today), loadLogs(supabase)]);
  const id = decodeURIComponent(eventId);
  const found = logQueue(weeks, today).find((q) => q.event.id === id);
  if (!found) redirect("/");

  const went = readAnswer(answer);
  return (
    <AttendanceProvider initial={logs} queue={[found]} fromLink={went === null ? null : { id, went }}>
      <LogPage event={found.event} nextUp={nextUp(weeks, today)} />
    </AttendanceProvider>
  );
}
