// Works out what the Automations page says about each automation.

import { dayLabel, shortDate } from "../weeks/format.ts";
import { ATTEMPTS, dueToday, ENOUGH, STARTS, SYNC, type Run, type ScheduledRun } from "./schedule.ts";

export type FullRun = Omit<Run, "details"> & {
  trigger: "schedule" | "manual";
  added: number | null;
  updated: number | null;
  flagged: number | null;
  details: Run["details"] & { isEnough?: boolean; removed?: string[] };
};
export type Status = "Success" | "Failed" | "Sync in Progress" | "Warning" | "Missed";

const LONGEST_RUN = 15 * 60000; // GitHub stops each automation after 10 minutes

const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const timeOf = (at: string) => new Date(at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
const dateOf = (at: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at));
const monthName = (month: string) => new Date(month).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const typeName = (run: ScheduledRun | null) => (!run ? "Daily Sync" : run.kind === "weekly" ? "Weekly Sync" : "Monthly Sync");

const isRunning = (run: Run, now: Date) => run.result === null && now.getTime() - Date.parse(run.started_at) < LONGEST_RUN;

export function runStatus(run: FullRun, now: Date): Status {
  if (isRunning(run, now)) return "Sync in Progress";
  if (run.result === null || run.result === "failed") return "Failed";
  const isShort = run.kind === "monthly" && run.details.isEnough === false;
  return run.result === "needs_attention" || isShort ? "Warning" : "Success";
}

// The latest day that a run was due and never started. Takes the newest run first.
function missedRun(source: string, history: Run[], today: string): { day: string; type: string } | null {
  for (let day = plusDays(today, -1); day > history[0].run_date; day = plusDays(day, -1)) {
    const run = source === SYNC ? null : dueToday(history, day, ENOUGH[source]);
    if (source === SYNC || run) return { day, type: typeName(run) };
  }
  return null;
}

function counts(run: FullRun): [number, string][] {
  const isSync = run.source === SYNC;
  const all: [number, string][] = [
    [run.added ?? 0, "added"],
    [run.updated ?? 0, isSync ? "moved" : "updated"],
    [run.details.removed?.length ?? 0, "removed"],
  ];
  return all.filter(([n]) => n > 0);
}

function describeRun(run: FullRun, now: Date): string {
  if (isRunning(run, now)) return "Still going";
  if (run.result === null) return "Started, but never finished";
  if (run.result === "failed") return run.details.isBlocked ? "The site blocked it" : "Stopped with an error";
  if (run.details.isLow) return "Found far fewer events than expected";
  if (run.kind === "monthly" && run.details.isEnough === false) {
    const found = `${run.details.months?.[run.target_month!.slice(0, 7)] ?? 0} found for ${monthName(run.target_month!)}`;
    return run.result === "needs_attention" ? `Only ${found}, after ${ATTEMPTS} attempts` : `${found} so far`;
  }
  if (run.result === "needs_attention" && run.details.isBlocked) return "The site blocked some event pages";
  const changes = counts(run);
  if (run.flagged) changes.push([run.flagged, "flagged"]);
  return changes.map(([n, label]) => `${n} ${label}`).join(", ") || "No changes";
}

function describeUpdate(run: FullRun): string {
  const [[n, label], ...rest] = counts(run);
  return [`${n} ${n === 1 ? "event" : "events"} ${label}`, ...rest.map(([m, other]) => `${m} ${other}`)].join(", ");
}

export function whenText(run: Run, today: string): string {
  const at = run.finished_at ?? run.started_at;
  const date = dateOf(at);
  const day = date === today ? "Today" : date === plusDays(today, -1) ? "Yesterday" : shortDate(date);
  return `${day} at ${timeOf(at)}`;
}

// The next start that hasn't passed. GitHub can be hours late, so a time that has passed is
// shown as due, not as next.
function startText(day: string, today: string, now: Date): string {
  const starts = STARTS.map((time) => `${day}T${time}:00Z`);
  const next = starts.find((start) => Date.parse(start) > now.getTime());
  if (day === today) return next ? `Today at ${timeOf(next)}` : `Was due today at ${timeOf(starts.at(-1)!)}`;
  const [weekday, date] = dayLabel(day).split(", ");
  const name = day === plusDays(today, 1) ? "Tomorrow" : day <= plusDays(today, 7) ? `${weekday} (${date})` : date;
  return `${name} at ${timeOf(starts[0])}`;
}

export function nextRun(source: string, history: Run[], today: string, now: Date): { type: string; when: string } {
  if (source === SYNC) {
    const latest = history.find((r) => r.run_date === today);
    const isFinished = history.some((r) => r.run_date === today && (r.result === "succeeded" || isRunning(r, now)));
    // After a failure, only the day's second start tries again.
    const canRetry = !latest || Date.parse(latest.started_at) < Date.parse(`${today}T${STARTS.at(-1)}:00Z`);
    return { type: typeName(null), when: startText(!isFinished && canRetry ? today : plusDays(today, 1), today, now) };
  }
  // A run that's still going is expected to work.
  const expected = history.map((r) => (isRunning(r, now) ? { ...r, result: "succeeded" as const } : r));
  for (let day = today; ; day = plusDays(day, 1)) {
    const run = dueToday(expected, day, ENOUGH[source]);
    if (run) return { type: typeName(run), when: startText(day, today, now) };
  }
}

export type Automation = {
  source: string;
  history: FullRun[]; // newest first
  lastUpdate: FullRun | null; // the latest run that changed anything
  lastSuccess: FullRun | null;
};

// One row of the table.
export function summarize({ source, history, lastUpdate, lastSuccess }: Automation, today: string, now: Date) {
  const next = nextRun(source, history, today, now);
  const updates = lastUpdate && { what: describeUpdate(lastUpdate), when: whenText(lastUpdate, today) };
  const latest = history[0];
  if (!latest) return { source, status: null, lastRun: "None yet", result: "", lastSuccess: null, updates, next };

  const missed = missedRun(source, history, today);
  const status: Status = missed ? "Missed" : runStatus(latest, now);
  const when = whenText(latest, today);
  return {
    source,
    status,
    lastRun: status === "Sync in Progress" ? `Started ${when.replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}` : when,
    result: !missed ? describeRun(latest, now) : missed.day === plusDays(today, -1) ? `Yesterday's ${missed.type} never started` : `The ${missed.type} on ${shortDate(missed.day)} never started`,
    lastSuccess: status === "Failed" || status === "Warning" ? (lastSuccess ? whenText(lastSuccess, today) : "None yet") : null,
    updates,
    next,
  };
}
