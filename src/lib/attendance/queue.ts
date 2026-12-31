import { shortDate, timeText, weekLabel } from "../weeks/format.ts";
import { hasPassed, isPast, weekStatus } from "../weeks/state.ts";
import type { WeekEvent, WeekInfo, WeekState } from "../weeks/types.ts";
import type { Logs } from "./questions.ts";

type Summary = { week: WeekInfo; events: WeekEvent[]; state: WeekState };

// An event dew can ask about. `past` is false during the event's own week.
export type LogEvent = { event: WeekEvent; past: boolean };

// The commitments whose day is over, in date order. dew asks from the day after, and never
// in a skipped week.
export const passedPlan = (events: WeekEvent[], state: WeekState, today: string) =>
  state.skipped ? [] : events.filter((e) => state.plan[e.id] && hasPassed(e.date, today));

// Everything to ask about, in the order Past Weeks lists it: newest week first.
export const logQueue = (weeks: Summary[], today: string): LogEvent[] =>
  [...weeks].reverse().flatMap(({ week, events, state }) => passedPlan(events, state, today).map((event) => ({ event, past: isPast(week.start, today) })));

// The next one to log, going down the list and then back to the top.
export function nextToLog(queue: LogEvent[], logs: Logs, id: string): WeekEvent | null {
  const at = queue.findIndex((q) => q.event.id === id);
  return [...queue.slice(at + 1), ...queue.slice(0, Math.max(at, 0))].find((q) => !logs[q.event.id])?.event ?? null;
}

// Only earlier weeks count, because this week's events are already on the home page.
export const leftToLog = (queue: LogEvent[], logs: Logs) => queue.filter((q) => q.past && !logs[q.event.id]).length;

export type NextUp = { href: string; title: string; detail: string; img: string | null };

// The next plan to look forward to, or else the next week to choose from.
export function nextUp(weeks: Summary[], today: string): NextUp | null {
  for (const { week, events, state } of weeks) {
    const event = state.skipped ? null : events.find((e) => state.plan[e.id] && !e.removed && !hasPassed(e.date, today));
    if (event) return { href: `/weeks/${week.start}`, title: event.name, detail: `${shortDate(event.date)}, ${timeText(event)}`, img: event.img };
  }
  const open = weeks.find(
    ({ week, events, state }) => weekStatus(week.start, today, week.isReady && events.some((e) => !e.removed && !hasPassed(e.date, today)), state) === "review",
  );
  return open ? { href: `/weeks/${open.week.start}`, title: weekLabel(open.week.start), detail: "Pick something to do", img: null } : null;
}
