// When each automation runs. The daily job and the Automations page both use these rules, so
// the page always matches what the job will do.
//
// Three sources post events a month at a time. From the 18th, dew looks for next month once
// a day until it finds enough, up to 5 times. A weekly check, on Mondays, keeps everything
// else current. Runs started by hand always read, and never use up an attempt.

export type Result = "succeeded" | "needs_attention" | "failed";
export type Run = {
  id: number;
  source: string;
  run_date: string;
  started_at: string;
  finished_at: string | null;
  result: Result | null; // null if it stopped before finishing
  found: number | null;
  alerted: boolean;
  kind: "monthly" | "weekly" | null; // null for daily runs and runs started by hand
  target_month: string | null;
  attempt: number | null;
  details: { isLow?: boolean; isBlocked?: boolean; months?: Record<string, number> };
};
export type ScheduledRun = { kind: "monthly"; target_month: string; attempt: number } | { kind: "weekly"; target_month: null; attempt: null };

export const SYNC = "Notion to dew";
export const AUTOMATIONS = ["Black Link Up", "Baby's All Right", "Lectures on Tap", "The Moth", "Recess Grove", SYNC];

// How many events next month needs before dew stops looking for it, which is about half of a
// usual month. Automations that aren't listed here run every day.
export const ENOUGH: Record<string, number | undefined> = { "Lectures on Tap": 10, "The Moth": 3, "Recess Grove": 20 };

// When the job starts each day, in UTC, from .github/workflows/sync.yml. The second start only
// does what hasn't succeeded yet.
export const STARTS = ["09:17", "15:17"];

const FIRST_DAY = 18;
export const ATTEMPTS = 5;

export const nextMonth = (today: string) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10);

export const hasEnough = (months: Record<string, number> | undefined, target: string, enough: number) => (months?.[target.slice(0, 7)] ?? 0) >= enough;
export const isDone = (r: Run) => r.result === "succeeded" || r.result === "needs_attention";

export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

// Null when nothing is due today. A run that stopped partway still counts as today's try.
export function dueToday(history: Run[], today: string, enough: number): ScheduledRun | null {
  const scheduled = history.filter((r) => r.kind);
  if (scheduled.some((r) => r.run_date === today)) return null;
  if (Number(today.slice(8)) >= FIRST_DAY) {
    const target_month = nextMonth(today);
    const isComplete = history.some((r) => isDone(r) && hasEnough(r.details.months, target_month, enough));
    const tries = scheduled.filter((r) => r.kind === "monthly" && r.target_month === target_month).length;
    if (!isComplete && tries < ATTEMPTS) return { kind: "monthly", target_month, attempt: tries + 1 };
  }
  // If GitHub skips Monday, the check happens on the next day it does start.
  const monday = mondayOf(today);
  const isChecked = scheduled.some((r) => r.run_date >= monday) || history.some((r) => r.run_date === today && isDone(r));
  return isChecked ? null : { kind: "weekly", target_month: null, attempt: null };
}
