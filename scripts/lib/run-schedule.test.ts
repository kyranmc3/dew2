import assert from "node:assert/strict";
import { test } from "node:test";
import { dueToday, nextMonth, type Run, type ScheduledRun } from "../../src/lib/automations/schedule.ts";
import type { Memory } from "./import-plan.ts";
import { countByMonth, isShortList, judge } from "./run-schedule.ts";

const run = (run_date: string, changes: Partial<Run> = {}): Run => ({ id: 1, source: "x", run_date, started_at: "", finished_at: "", result: "succeeded", found: 30, alerted: false, kind: "weekly", target_month: null, attempt: null, details: {}, ...changes });
const today = "2027-01-11";
const february = "2027-02-01";
const attempt = (day: number, n: number, changes: Partial<Run> = {}) => run(`2027-01-${day}`, { kind: "monthly", target_month: february, attempt: n, details: { months: { "2027-02": 2 } }, ...changes });
const newestFirst = (...runs: Run[]) => runs.toReversed();
const weekly: ScheduledRun = { kind: "weekly", target_month: null, attempt: null };
const monthly = (n: number): ScheduledRun => ({ kind: "monthly", target_month: february, attempt: n });

test("the next month follows the year", () => {
  assert.equal(nextMonth("2027-01-18"), "2027-02-01");
  assert.equal(nextMonth("2027-12-31"), "2028-01-01");
  assert.deepEqual(countByMonth(["2027-01-05", "2027-01-30", "2027-02-01"]), { "2027-01": 2, "2027-02": 1 });
});

test("before the 18th, only Mondays are due", () => {
  // 2027-01-11 is a Monday.
  const lastWeek = run("2027-01-04");
  assert.deepEqual(dueToday([lastWeek], "2027-01-11", 10), weekly);
  assert.equal(dueToday(newestFirst(lastWeek, run("2027-01-11")), "2027-01-11", 10), null);
  assert.equal(dueToday(newestFirst(lastWeek, run("2027-01-11")), "2027-01-17", 10), null);
});

test("a failed weekly check tries again the next day, three times a week at most", () => {
  const failed = (day: number) => run(`2027-01-${day}`, { result: "failed" });
  assert.equal(dueToday([failed(11)], "2027-01-11", 10), null);
  assert.deepEqual(dueToday([failed(11)], "2027-01-12", 10), weekly);
  assert.deepEqual(dueToday(newestFirst(failed(11), run("2027-01-12", { result: null })), "2027-01-13", 10), weekly);
  assert.equal(dueToday(newestFirst(failed(11), run("2027-01-12")), "2027-01-13", 10), null);
  const used = newestFirst(failed(11), failed(12), failed(13));
  assert.equal(dueToday(used, "2027-01-14", 10), null);
  assert.equal(dueToday(used, "2027-01-17", 10), null);
  assert.deepEqual(dueToday(used, "2027-01-18", undefined), weekly);
});

test("a skipped weekly check is made up, and a short list doesn't repeat it", () => {
  assert.deepEqual(dueToday([run("2027-01-04")], "2027-01-12", 10), weekly);
  assert.equal(dueToday([run("2027-01-11", { result: "needs_attention" })], "2027-01-12", 10), null);
});

test("sources without a monthly rule are only checked weekly", () => {
  for (const day of [18, 19, 20, 21, 22, 23, 24]) assert.equal(dueToday([run("2027-01-18")], `2027-01-${day}`, undefined), null);
  assert.deepEqual(dueToday([run("2027-01-18")], "2027-01-25", undefined), weekly);
});

test("from the 18th, thin and failed tries repeat daily, five times at most", () => {
  const tries: Run[] = [];
  for (let day = 18; day <= 22; day += 1) {
    const due = dueToday(tries.toReversed(), `2027-01-${day}`, 10);
    assert.deepEqual(due, monthly(day - 17));
    tries.push(attempt(day, day - 17, day % 2 ? { result: "failed", details: {} } : {}));
    assert.equal(dueToday(tries.toReversed(), `2027-01-${day}`, 10), null);
  }
  for (const date of ["2027-01-23", "2027-01-24", "2027-02-02"]) assert.equal(dueToday(newestFirst(...tries, run("2027-02-01")), date, 10), null);
  // The weekly check goes on, and the next month starts again at one.
  assert.deepEqual(dueToday(tries.toReversed(), "2027-01-25", 10), weekly);
  assert.deepEqual(dueToday(tries.toReversed(), "2027-02-18", 10), { kind: "monthly", target_month: "2027-03-01", attempt: 1 });
});

test("a late start still gets five tries", () => {
  assert.deepEqual(dueToday([run("2027-01-18", { result: "failed" })], "2027-01-20", 10), monthly(1));
});

test("a month is complete once any run finds enough", () => {
  const enough = { "2027-01": 20, "2027-02": 10 };
  for (const found of [run("2027-01-11", { details: { months: enough } }), attempt(18, 1, { details: { months: enough } }), run("2027-01-17", { kind: null, details: { months: enough } })]) {
    assert.equal(dueToday([run("2027-01-18"), found], "2027-01-19", 10), null);
  }
  // Not if that run failed.
  assert.deepEqual(dueToday([run("2027-01-11", { result: "failed", details: { months: enough } })], "2027-01-19", 10), monthly(1));
});

test("a run by hand doesn't use up an attempt, but can stand in for a weekly check", () => {
  assert.deepEqual(dueToday([run("2027-01-18", { kind: null })], "2027-01-18", 10), monthly(1));
  assert.equal(dueToday([run("2027-01-11", { kind: null })], "2027-01-11", 10), null);
  assert.deepEqual(dueToday([run("2027-01-11", { kind: null, result: "failed" })], "2027-01-11", 10), weekly);
});

test("a run that stopped partway counts as that day's try", () => {
  const stopped = attempt(18, 1, { result: null, finished_at: null });
  assert.equal(dueToday([stopped], "2027-01-18", 10), null);
  assert.deepEqual(dueToday([stopped], "2027-01-19", 10), monthly(2));
});

test("monthly tries stay quiet until the last one", () => {
  const thin = { months: { "2027-02": 9 } };
  assert.deepEqual(judge(monthly(1), { months: { "2027-02": 10 } }, [], today, 10), { result: "succeeded", isEnough: true, alerted: false });
  for (const outcome of [thin, { ...thin, isLow: true }, { hasFailed: true }, { months: { "2027-02": 30 }, isBlocked: true }]) {
    assert.equal(judge(monthly(4), outcome, [attempt(20, 3, { result: "failed" })], today, 10).alerted, false);
    assert.equal(judge(monthly(5), outcome, [], today, 10).alerted, true);
    assert.equal(judge(monthly(5), outcome, [], today, 10).isEnough, false);
  }
  assert.equal(judge(monthly(1), thin, [], today, 10).result, "succeeded");
  assert.equal(judge(monthly(5), thin, [], today, 10).result, "needs_attention");
  assert.equal(judge(monthly(1), { isBlocked: true, months: { "2027-02": 30 } }, [], today, 10).result, "failed");
  // A complete month doesn't hide a short list.
  assert.equal(judge(monthly(1), { months: { "2027-02": 10 }, isLow: true }, [], today, 10).alerted, true);
});

test("a weekly check alerts on its last failed try, or when the list is short", () => {
  assert.deepEqual(judge(weekly, {}, [], today, 10), { result: "succeeded", isEnough: null, alerted: false });
  const failed = (date: string, changes: Partial<Run> = {}) => run(date, { result: "failed", ...changes });
  const alerts = (date: string, history: Run[], outcome: Parameters<typeof judge>[1] = { hasFailed: true }) => judge(weekly, outcome, history, date, undefined).alerted;
  assert.equal(alerts("2027-01-11", [failed("2027-01-06"), failed("2027-01-05")]), false);
  assert.equal(alerts("2027-01-12", [failed("2027-01-11")]), false);
  assert.equal(alerts("2027-01-13", [failed("2027-01-12"), failed("2027-01-11")]), true);
  assert.equal(alerts("2027-01-13", [failed("2027-01-12", { kind: null }), failed("2027-01-11")]), false);
  assert.equal(alerts("2027-01-13", [failed("2027-01-12"), failed("2027-01-11")], {}), false);
  assert.equal(alerts("2027-01-17", []), true); // a Sunday
  assert.equal(judge(weekly, { isBlocked: true }, [], today, undefined).result, "failed");
  assert.deepEqual(judge(weekly, { isLow: true }, [], today, 10), { result: "needs_attention", isEnough: null, alerted: true });
});

const known = (key: string, event_date: string, changes: Partial<Memory> = {}): Memory => ({ source_key: key, notion_page_id: key, event_date, last_seen: { name: key }, missed_runs: 0, flag: null, page_checked_on: null, ...changes });
const four = ["a", "b", "c", "d"].map((key) => known(key, "2027-01-20"));

test("a month running out isn't a short list, but missing events are", () => {
  const past = Array.from({ length: 20 }, (_, i) => known(`past${i}`, "2027-01-05"));
  assert.equal(isShortList(new Set(["a", "b"]), [...past, ...four], [], [], today), false);
  assert.equal(isShortList(new Set(["a"]), [...past, ...four], [], [], today), true);
  assert.equal(isShortList(new Set(), four.slice(1), [], [], today), false);
});

test("events a source can't show, or that are already flagged, aren't expected", () => {
  assert.equal(isShortList(new Set(), four, [{ from: "2027-01-20", to: "2027-01-31" }], [], today), false);
  assert.equal(isShortList(new Set(["a"]), four.map((m, i) => (i > 1 ? { ...m, flag: "missing" as const } : m)), [], [], today), false);
});

test("a list that stays short is accepted on the third day", () => {
  const low = (date: string) => run(date, { result: "needs_attention", details: { isLow: true } });
  assert.equal(isShortList(new Set(), four, [], [low("2027-01-04")], today), true);
  assert.equal(isShortList(new Set(), four, [], [low("2027-01-04"), low("2027-01-04")], today), true);
  assert.equal(isShortList(new Set(), four, [], [low("2027-01-04"), low("2026-12-28")], today), false);
  assert.equal(isShortList(new Set(), four, [], [low("2027-01-04"), run("2026-12-28"), low("2026-12-21")], today), true);
});
