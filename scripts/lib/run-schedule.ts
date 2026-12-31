// Decides whether a scheduled run went well enough. When they run is in
// src/lib/automations/schedule.ts.

import { ATTEMPTS, hasEnough, isDone, thisWeek, WEEKLY_TRIES, type Result, type Run, type ScheduledRun } from "../../src/lib/automations/schedule.ts";
import type { Memory } from "./import-plan.ts";

export type Gap = { from: string; to: string }; // dates a source didn't show, both included

export function countByMonth(dates: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const date of dates) counts[date.slice(0, 7)] = (counts[date.slice(0, 7)] ?? 0) + 1;
  return counts;
}

// Monthly sources shrink through the month, so a count can't be compared with the last run's.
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

// A failed try only sends an alert once it's the last one for its month or week.
export function judge(run: ScheduledRun, outcome: Outcome, history: Run[], today: string, enough: number | undefined): { result: Result; isEnough: boolean | null; alerted: boolean } {
  const hasFailed = !!(outcome.hasFailed || outcome.isBlocked);
  if (run.kind === "monthly") {
    const isEnough = !hasFailed && hasEnough(outcome.months, run.target_month, enough!);
    const isLast = run.attempt >= ATTEMPTS;
    const needsAttention = outcome.isLow || (!isEnough && isLast);
    return { result: hasFailed ? "failed" : needsAttention ? "needs_attention" : "succeeded", isEnough, alerted: isEnough ? !!outcome.isLow : isLast };
  }
  if (!hasFailed) return { result: outcome.isLow ? "needs_attention" : "succeeded", isEnough: null, alerted: !!outcome.isLow };
  const isSunday = new Date(today).getUTCDay() === 0; // no days left to try again this week
  return { result: "failed", isEnough: null, alerted: isSunday || thisWeek(history, today).length + 1 >= WEEKLY_TRIES };
}
