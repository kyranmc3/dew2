// Works out what the Automations page says about each automation.

import { shortDate } from "../weeks/format.ts";
import { ATTEMPTS, dueToday, ENOUGH, SYNC, type Run, type ScheduledRun } from "./schedule.ts";

export type FullRun = Omit<Run, "details"> & {
  trigger: "schedule" | "manual";
  added: number | null;
  updated: number | null;
  flagged: number | null;
  details: Run["details"] & { isEnough?: boolean; error?: string; added?: string[]; updated?: string[]; flagged?: string[]; removed?: string[]; moved?: string[] };
};
export type Status = "Worked" | "Not enough yet" | "Running" | "Needs a look" | "Failed" | "Stopped partway" | "Late" | "Hasn't run yet";

const NEEDS_A_LOOK: Status[] = ["Needs a look", "Failed", "Stopped partway", "Late"];
export const needsALook = (status: Status) => NEEDS_A_LOOK.includes(status);

const LONGEST_RUN = 15 * 60000; // GitHub stops each automation after 10 minutes
const LAST_START = "15:17"; // the day's second start in UTC, from .github/workflows/sync.yml

const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const inNewYork = (at: string, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", ...options });
const dateOf = (at: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at));
const monthName = (month: string) => new Date(month).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

export function runStatus(run: FullRun, now: Date): Status {
  if (run.result === null) return now.getTime() - Date.parse(run.started_at) < LONGEST_RUN ? "Running" : "Stopped partway";
  if (run.result === "failed") return "Failed";
  if (run.result === "needs_attention") return "Needs a look";
  return run.kind === "monthly" && run.details.isEnough === false ? "Not enough yet" : "Worked";
}

// Whether a day it was due has ended without a run. Takes the newest run first.
function isLate(source: string, history: Run[], today: string): boolean {
  const enough = ENOUGH[source];
  for (let day = plusDays(history[0].run_date, 1); day < today; day = plusDays(day, 1)) {
    if (!enough || dueToday(history, day, enough)) return true;
  }
  return false;
}

export function currentStatus(source: string, history: FullRun[], today: string, now: Date): Status {
  if (history.length === 0) return "Hasn't run yet";
  return isLate(source, history, today) ? "Late" : runStatus(history[0], now);
}

function describeNext(day: string, today: string, run: ScheduledRun | null): string {
  const when = day === today ? "later today" : day === plusDays(today, 1) ? "tomorrow" : shortDate(day);
  if (!run) return when;
  return `${when}, ${run.kind === "weekly" ? "weekly check" : `attempt ${run.attempt} of ${ATTEMPTS} for ${monthName(run.target_month)}`}`;
}

export function nextRun(source: string, history: Run[], today: string): string {
  const enough = ENOUGH[source];
  if (!enough) {
    const latest = history.find((r) => r.run_date === today);
    const isFinished = history.some((r) => r.run_date === today && r.result === "succeeded");
    // After a failure, only the day's second start tries again.
    const canRetry = !latest || new Date(latest.started_at).toISOString().slice(11, 16) < LAST_START;
    return describeNext(!isFinished && canRetry ? today : plusDays(today, 1), today, null);
  }
  for (let day = today; ; day = plusDays(day, 1)) {
    const run = dueToday(history, day, enough);
    if (run) return describeNext(day, today, run);
  }
}

export function whenText(run: Run, today: string): string {
  const at = run.finished_at ?? run.started_at;
  const date = dateOf(at);
  const day = date === today ? "Today" : date === plusDays(today, -1) ? "Yesterday" : shortDate(date);
  return `${day}, ${inNewYork(at, { hour: "numeric", minute: "2-digit" })}`;
}

export const lastSuccess = (history: FullRun[], now: Date) => history.find((r) => runStatus(r, now) === "Worked");

function countsText(run: FullRun): string {
  const isSync = run.source === SYNC;
  const counts: [number, string][] = [
    [run.added ?? 0, "added"],
    [run.updated ?? 0, isSync ? "moved" : "updated"],
    [isSync ? (run.details.removed?.length ?? 0) : (run.flagged ?? 0), isSync ? "removed" : "flagged"],
  ];
  const text = counts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(", ");
  return text ? `${text}.` : "Nothing new.";
}

// One line on how a run went.
export function describeRun(run: FullRun, now: Date): string {
  const status = runStatus(run, now);
  if (status === "Running") return "It's still going.";
  if (status === "Stopped partway") return "It started, but never finished.";
  const forMonth = run.target_month ? `${run.details.months?.[run.target_month.slice(0, 7)] ?? 0} found for ${monthName(run.target_month)}` : "";
  if (status === "Not enough yet") return `${forMonth}. ${countsText(run)}`;
  if (status === "Failed") return run.details.isBlocked ? "The site blocked it." : "It stopped with an error.";
  if (status === "Needs a look") {
    if (run.details.isLow) return "It found far fewer events than expected.";
    if (run.details.isEnough === false) return `Only ${forMonth}, after ${ATTEMPTS} attempts.`;
    if (run.details.isBlocked) return "The site keeps blocking its event pages.";
  }
  return countsText(run);
}

export function runKind(run: FullRun): string {
  if (run.trigger === "manual") return "Started by hand";
  if (run.kind === "monthly") return `Attempt ${run.attempt} of ${ATTEMPTS} for ${monthName(run.target_month!)}`;
  return run.kind === "weekly" ? "Weekly check" : "Daily run";
}

// The run history stores dates like 2027-02-09, which read better as Tue, Feb 9.
const readable = (line: string) => line.replace(/\d{4}-\d{2}-\d{2}/g, shortDate);

export function changeLists(run: FullRun): { label: string; lines: string[] }[] {
  const { added, updated, moved, removed, flagged } = run.details;
  return [
    { label: "Added", lines: added },
    { label: "Updated", lines: updated },
    { label: "Moved", lines: moved },
    { label: "Removed", lines: removed },
    { label: "Flagged", lines: flagged },
  ].flatMap(({ label, lines }) => (lines?.length ? [{ label, lines: lines.map(readable) }] : []));
}

export function headline(statuses: Status[]): string {
  const count = statuses.filter(needsALook).length;
  if (count === 0) return `All ${statuses.length} are working.`;
  return `${count} of ${statuses.length} ${count === 1 ? "needs" : "need"} a look.`;
}
