import type { SupabaseClient } from "@supabase/supabase-js";
import { applicable, type Attendance, type Logs } from "./questions.ts";

// Everything this user has logged. Row-level security limits it to them.
export async function loadLogs(supabase: SupabaseClient): Promise<Logs> {
  const { data, error } = await supabase
    .from("attendance")
    .select("event_id, went, rating, again, company, met_someone, good, bad, reasons, good_other, bad_other, reasons_other, note");
  if (error) throw new Error(error.message);
  return Object.fromEntries(
    data.map((r) => [
      r.event_id,
      {
        went: r.went, rating: r.rating, again: r.again, company: r.company, metSomeone: r.met_someone, good: r.good, bad: r.bad, reasons: r.reasons,
        goodOther: r.good_other ?? "", badOther: r.bad_other ?? "", reasonsOther: r.reasons_other ?? "", note: r.note ?? "",
      },
    ]),
  );
}

// Saves one event's answers, or clears them. The database fills in whose they are.
export async function saveLog(supabase: SupabaseClient, eventId: string, attendance: Attendance | undefined) {
  const table = supabase.from("attendance");
  const a = attendance && applicable(attendance);
  const { error } = a
    ? await table.upsert({
        event_id: eventId, went: a.went, rating: a.rating, again: a.again, company: a.company, met_someone: a.metSomeone, good: a.good, bad: a.bad, reasons: a.reasons,
        good_other: a.goodOther || null, bad_other: a.badOther || null, reasons_other: a.reasonsOther || null, note: a.note || null,
      }, { onConflict: "user_id,event_id" })
    : await table.delete().eq("event_id", eventId);
  if (error) throw new Error(error.message);
}
