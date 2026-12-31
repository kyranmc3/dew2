import assert from "node:assert/strict";
import { test } from "node:test";
import { nextRun, runStatus, summarize, whenText, type Automation, type FullRun } from "./status.ts";

const BLACK_LINK_UP = "Black Link Up", LECTURES = "Lectures on Tap", SYNC = "Notion to dew", DAILY = SYNC;
const run = (run_date: string, changes: Partial<FullRun> = {}): FullRun => ({
  id: 1, source: BLACK_LINK_UP, trigger: "schedule", run_date, started_at: `${run_date}T14:00:00Z`, finished_at: `${run_date}T14:05:00Z`, result: "succeeded",
  found: 30, added: 0, updated: 0, flagged: 0, alerted: false, kind: null, target_month: null, attempt: null, details: {}, ...changes,
});
const weekly = (date: string, changes: Partial<FullRun> = {}) => run(date, { source: LECTURES, kind: "weekly", ...changes });
const attempt = (day: number, n: number, found = 2, changes: Partial<FullRun> = {}) =>
  weekly(`2027-01-${day}`, { kind: "monthly", target_month: "2027-02-01", attempt: n, details: { months: { "2027-02": found }, isEnough: found >= 10 }, ...changes });
const at = (time: string) => new Date(time);
const noon = at("2027-01-20T17:00:00Z");

const row = (source: string, history: FullRun[], today: string, now = noon, found: Partial<Automation> = {}) => summarize({ source, history, lastUpdate: null, lastSuccess: null, ...found }, today, now);
const result = (r: FullRun) => row(r.source, [r], r.run_date).result;
const morning = (date: string) => at(`${date}T14:06:00Z`); // after the first start, before the second
const next = (source: string, history: FullRun[], today: string, now = morning(today)) => { const { type, when } = nextRun(source, history, today, now); return `${type}, ${when}`; };

test("a run's status comes from its result", () => {
  assert.equal(runStatus(run("2027-01-20"), noon), "Success");
  assert.equal(runStatus(run("2027-01-20", { result: "failed" }), noon), "Failed");
  assert.equal(runStatus(run("2027-01-20", { result: "needs_attention" }), noon), "Warning");
  assert.equal(runStatus(attempt(19, 2), noon), "Warning");
  assert.equal(runStatus(attempt(19, 2, 12), noon), "Success");
});

test("an unfinished run is in progress for 15 minutes, then failed", () => {
  const open = run("2027-01-20", { result: null, finished_at: null });
  assert.equal(runStatus(open, at("2027-01-20T14:14:59Z")), "Sync in Progress");
  assert.equal(runStatus(open, at("2027-01-20T14:15:00Z")), "Failed");
  const before = row(DAILY, [open], "2027-01-20", at("2027-01-20T14:10:00Z")), after = row(DAILY, [open], "2027-01-20", at("2027-01-20T14:30:00Z"));
  assert.deepEqual([before.lastRun, before.result, before.next.when], ["Started today at 9:00 AM", "Still going", "Tomorrow at 4:17 AM"]);
  assert.deepEqual([after.lastRun, after.result, after.next.when], ["Today at 9:00 AM", "Started, but never finished", "Today at 10:17 AM"]);
});

test("a daily sync is missed once a whole day passes without a run", () => {
  assert.equal(row(DAILY, [run("2027-01-19")], "2027-01-20").status, "Success");
  const missed = row(DAILY, [run("2027-01-18", { result: "failed" })], "2027-01-20");
  assert.deepEqual([missed.status, missed.lastRun, missed.result, missed.lastSuccess], ["Missed", "Mon, Jan 18 at 9:05 AM", "Yesterday's Daily Sync never started", null]);
});

test("a weekly sync is only missed after a day it was due", () => {
  const history = [weekly("2027-01-04")];
  assert.equal(row(LECTURES, history, "2027-01-10").status, "Success");
  assert.equal(row(LECTURES, history, "2027-01-11").status, "Success");
  assert.deepEqual([row(LECTURES, history, "2027-01-12")].map((r) => [r.status, r.result]), [["Missed", "Yesterday's Weekly Sync never started"]]);
});

test("a monthly attempt can be missed too", () => {
  assert.equal(row(LECTURES, [attempt(18, 1)], "2027-01-19").status, "Warning");
  assert.equal(row(LECTURES, [attempt(18, 1)], "2027-01-20").result, "Yesterday's Monthly Sync never started");
});

test("a missed run from before yesterday is named by its date", () => {
  // Wednesday, March 31 was the last day to look for April, and that week's check was already done.
  const history = [weekly("2027-03-30", { kind: "monthly", target_month: "2027-04-01", attempt: 1, details: { months: {}, isEnough: false } })];
  assert.equal(row(LECTURES, history, "2027-04-02").result, "The Monthly Sync on Wed, Mar 31 never started");
});

test("a run started by hand on the due day isn't missed", () => {
  const history = [weekly("2027-01-11", { kind: null, trigger: "manual" }), weekly("2027-01-04")];
  assert.equal(row(LECTURES, history, "2027-01-12").status, "Success");
});

test("a new source has no status, and shows when its first run is due", () => {
  const fresh = row(DAILY, [], "2027-01-20", morning("2027-01-20"));
  assert.deepEqual([fresh.status, fresh.lastRun, fresh.result, fresh.updates], [null, "None yet", "", null]);
  assert.equal(fresh.next.when, "Today at 10:17 AM");
});

test("a daily sync runs tomorrow, or later today if it hasn't worked yet", () => {
  assert.equal(next(DAILY, [run("2027-01-20")], "2027-01-20"), "Daily Sync, Tomorrow at 4:17 AM");
  assert.equal(next(SYNC, [run("2027-01-19", { source: SYNC })], "2027-01-20", at("2027-01-20T06:00:00Z")), "Daily Sync, Today at 4:17 AM");
  assert.equal(next(DAILY, [run("2027-01-20", { result: "failed" })], "2027-01-20"), "Daily Sync, Today at 10:17 AM");
  assert.equal(next(DAILY, [run("2027-01-20", { result: "failed", started_at: "2027-01-20T16:40:00Z" })], "2027-01-20", at("2027-01-20T17:00:00Z")), "Daily Sync, Tomorrow at 4:17 AM");
});

test("a start time that has passed is due, not next", () => {
  assert.equal(next(DAILY, [run("2027-01-19")], "2027-01-20", at("2027-01-20T15:18:00Z")), "Daily Sync, Was due today at 10:17 AM");
  assert.equal(next(LECTURES, [weekly("2027-01-04")], "2027-01-11", at("2027-01-11T20:00:00Z")), "Weekly Sync, Was due today at 10:17 AM");
});

test("start times are an hour later in summer", () => {
  assert.equal(next(DAILY, [run("2027-07-20")], "2027-07-20"), "Daily Sync, Tomorrow at 5:17 AM");
  assert.equal(next(DAILY, [run("2027-07-19")], "2027-07-20"), "Daily Sync, Today at 11:17 AM");
});

test("next run follows the weekly and monthly rules", () => {
  assert.equal(next(LECTURES, [weekly("2027-01-04")], "2027-01-05"), "Weekly Sync, Monday (Jan 11) at 4:17 AM");
  assert.equal(next(LECTURES, [weekly("2027-01-04")], "2027-01-04"), "Weekly Sync, Monday (Jan 11) at 4:17 AM");
  assert.equal(next(LECTURES, [weekly("2027-01-04")], "2027-01-11"), "Weekly Sync, Today at 10:17 AM");
  assert.equal(next(LECTURES, [weekly("2027-01-11")], "2027-01-17"), "Monthly Sync, Tomorrow at 4:17 AM");
  assert.equal(next(LECTURES, [attempt(19, 2), attempt(18, 1)], "2027-01-19"), "Monthly Sync, Tomorrow at 4:17 AM");
  assert.equal(next(LECTURES, [attempt(18, 1, 12)], "2027-01-18"), "Weekly Sync, Monday (Jan 25) at 4:17 AM");
  const used = [22, 21, 20, 19, 18].map((day, i) => attempt(day, 5 - i));
  assert.equal(next(LECTURES, used, "2027-01-22"), "Weekly Sync, Monday (Jan 25) at 4:17 AM");
});

test("Dec 31's runs by hand leave a weekly sync for the next day", () => {
  const history = [weekly("2026-12-31", { kind: null, trigger: "manual", details: { months: { "2027-01": 24 } } })];
  assert.equal(next(LECTURES, history, "2026-12-31"), "Weekly Sync, Tomorrow at 4:17 AM");
});

test("times are in New York", () => {
  const late = run("2026-12-30", { finished_at: "2026-12-31T04:09:09Z" });
  assert.equal(whenText(late, "2026-12-30"), "Today at 11:09 PM");
  assert.equal(whenText(late, "2026-12-31"), "Yesterday at 11:09 PM");
  assert.equal(whenText(late, "2027-01-02"), "Wed, Dec 30 at 11:09 PM");
});

test("each result is described in a few words", () => {
  assert.equal(result(run("2027-01-20")), "No changes");
  assert.equal(result(run("2027-01-20", { added: 41, updated: 19, flagged: 1 })), "41 added, 19 updated, 1 flagged");
  assert.equal(result(run("2027-01-20", { source: SYNC, added: 42, updated: 1, details: { removed: ["A", "B"] } })), "42 added, 1 moved, 2 removed");
  assert.equal(result(attempt(19, 2)), "2 found for February so far");
  assert.equal(result(attempt(22, 5, 2, { result: "needs_attention" })), "Only 2 found for February, after 5 attempts");
  assert.equal(result(run("2027-01-20", { result: "failed", details: { isBlocked: true } })), "The site blocked it");
  assert.equal(result(run("2027-01-20", { result: "failed" })), "Stopped with an error");
  assert.equal(result(run("2027-01-20", { result: "needs_attention", details: { isLow: true } })), "Found far fewer events than expected");
  assert.equal(result(run("2027-01-20", { result: "needs_attention", details: { isBlocked: true } })), "The site blocked some event pages");
});

test("the last success only shows for Failed and Warning", () => {
  const lastSuccess = run("2027-01-19");
  const shown = (latest: FullRun) => row(latest.source, [latest], "2027-01-20", noon, { lastSuccess }).lastSuccess;
  assert.equal(shown(run("2027-01-20", { result: "failed" })), "Yesterday at 9:05 AM");
  assert.equal(shown(run("2027-01-20", { result: "needs_attention" })), "Yesterday at 9:05 AM");
  assert.equal(shown(run("2027-01-20")), null);
  assert.equal(row(DAILY, [run("2027-01-20", { result: "failed" })], "2027-01-20").lastSuccess, "None yet");
});

test("last updates say what changed and when, without flagged events", () => {
  const updates = (changes: Partial<FullRun>) => row(DAILY, [run("2027-01-20")], "2027-01-20", noon, { lastUpdate: run("2027-01-04", changes) }).updates;
  assert.deepEqual(updates({ added: 49 }), { what: "49 events added", when: "Mon, Jan 4 at 9:05 AM" });
  assert.equal(updates({ updated: 1, flagged: 3 })?.what, "1 event updated");
  assert.equal(updates({ added: 41, updated: 19 })?.what, "41 events added, 19 updated");
  assert.equal(updates({ source: SYNC, details: { removed: ["A"] } })?.what, "1 event removed");
});

test("sources without a monthly rule are weekly all month", () => {
  assert.equal(next(BLACK_LINK_UP, [weekly("2027-01-18")], "2027-01-19"), "Weekly Sync, Monday (Jan 25) at 4:17 AM");
});

test("a failed weekly sync tries again tomorrow, and a running one is expected to work", () => {
  const failed = weekly("2027-01-11", { result: "failed" });
  assert.equal(next(BLACK_LINK_UP, [failed], "2027-01-11"), "Weekly Sync, Tomorrow at 4:17 AM");
  assert.equal(row(BLACK_LINK_UP, [failed], "2027-01-13").status, "Missed");
  const running = weekly("2027-01-11", { result: null, finished_at: null });
  assert.equal(next(BLACK_LINK_UP, [running], "2027-01-11"), "Weekly Sync, Monday (Jan 18) at 4:17 AM");
});
