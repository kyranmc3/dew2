// Decides when the monthly sources run, and whether a run went well enough.
//
// They post events a month at a time. From the 18th, dew looks for next month once a day
// until it finds enough, up to 5 times. A weekly check, on Mondays, keeps everything else
// current. Runs started by hand always read, and never use up an attempt.

import type { Memory } from "./import-plan.ts";
import type { Result, Run } from "./run-history.ts";

export type Gap = { from: string; to: string }; // dates a source didn't show, both included
export type ScheduledRun = { kind: "monthly"; target_month: string; attempt: number } | { kind: "weekly"; target_month: null; attempt: null };

const FIRST_DAY = 18;
export const ATTEMPTS = 5;

export const nextMonth = (today: string) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10);

export function countByMonth(dates: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const date of dates) counts[date.slice(0, 7)] = (counts[date.slice(0, 7)] ?? 0) + 1;
  return counts;
}

const hasEnough = (months: Record<string, number> | undefined, target: string, enough: number) => (months?.[target.slice(0, 7)] ?? 0) >= enough;
const isDone = (r: Run) => r.result === "succeeded" || r.result === "needs_attention";

function mondayOf(today: string): string {
  const day = new Date(`${today}T00:00:00Z`);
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

// These sources shrink through the month, so a count can't be compared with the last run's.
// Instead, at least half of the events dew already expects should still be listed.
const FEWEST_TO_JUDGE = 4;
export function isShortList(listedKeys: Set<string>, memory: Memory[], gaps: Gap[], history: Run[], today: string): boolean {
  const expected = memory.filter((m) => m.flag === null && Object.keys(m.last_seen).length > 0 && m.event_date > today && !gaps.some((g) => m.event_date >= g.from && m.event_date <= g.to));
  if (expected.length < FEWEST_TO_JUDGE) return false;
  if (expected.filter((m) => listedKeys.has(m.source_key)).length >= expected.length / 2) return false;
  // After two short lists on earlier days, accept that the events really are gone.
  const earlier = new Map(history.filter((r) => isDone(r) && r.run_date < today).map((r) => [r.run_date, r] as const).reverse());
  const lastTwo = [...earlier.values()].slice(-2);
  return !(lastTwo.length === 2 && lastTwo.every((r) => r.details.isLow));
}

export type Outcome = { months?: Record<string, number>; isLow?: boolean; isBlocked?: boolean; hasFailed?: boolean };

// A monthly try only sends an alert once it's the last one. A failed weekly check waits to
// see whether the next one fails too.
export function judge(run: ScheduledRun, outcome: Outcome, history: Run[], enough: number): { result: Result; isEnough: boolean | null; alerted: boolean } {
  const hasFailed = !!(outcome.hasFailed || outcome.isBlocked);
  if (run.kind === "monthly") {
    const isEnough = !hasFailed && hasEnough(outcome.months, run.target_month, enough);
    const isLast = run.attempt >= ATTEMPTS;
    const needsAttention = outcome.isLow || (!isEnough && isLast);
    return { result: hasFailed ? "failed" : needsAttention ? "needs_attention" : "succeeded", isEnough, alerted: isEnough ? !!outcome.isLow : isLast };
  }
  if (!hasFailed) return { result: outcome.isLow ? "needs_attention" : "succeeded", isEnough: null, alerted: !!outcome.isLow };
  const before = history.find((r) => r.kind);
  return { result: "failed", isEnough: null, alerted: !!before && !isDone(before) };
}
