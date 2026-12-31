import assert from "node:assert/strict";
import { test } from "node:test";
import { changeLists, currentStatus, describeRun, headline, lastSuccess, nextRun, runKind, runStatus, whenText, type FullRun } from "./status.ts";

const DAILY = "Black Link Up", LECTURES = "Lectures on Tap", SYNC = "Notion to dew";
const run = (run_date: string, changes: Partial<FullRun> = {}): FullRun => ({
  id: 1, source: DAILY, trigger: "schedule", run_date, started_at: `${run_date}T14:00:00Z`, finished_at: `${run_date}T14:05:00Z`, result: "succeeded",
  found: 30, added: 0, updated: 0, flagged: 0, alerted: false, kind: null, target_month: null, attempt: null, details: {}, ...changes,
});
const weekly = (date: string, changes: Partial<FullRun> = {}) => run(date, { source: LECTURES, kind: "weekly", ...changes });
const attempt = (day: number, n: number, found = 2, changes: Partial<FullRun> = {}) =>
  weekly(`2027-01-${day}`, { kind: "monthly", target_month: "2027-02-01", attempt: n, details: { months: { "2027-02": found }, isEnough: found >= 10 }, ...changes });
const at = (time: string) => new Date(time);
const noon = at("2027-01-20T17:00:00Z");

test("a run's status comes from its result", () => {
  assert.equal(runStatus(run("2027-01-20"), noon), "Worked");
  assert.equal(runStatus(run("2027-01-20", { result: "failed" }), noon), "Failed");
  assert.equal(runStatus(run("2027-01-20", { result: "needs_attention" }), noon), "Needs a look");
  assert.equal(runStatus(attempt(19, 2), noon), "Not enough yet");
  assert.equal(runStatus(attempt(19, 2, 12), noon), "Worked");
});

test("an unfinished run is running for 15 minutes, then stopped partway", () => {
  const open = run("2027-01-20", { result: null, finished_at: null });
  assert.equal(runStatus(open, at("2027-01-20T14:14:59Z")), "Running");
  assert.equal(runStatus(open, at("2027-01-20T14:15:00Z")), "Stopped partway");
});

test("a daily automation is late once a whole day passes without a run", () => {
  assert.equal(currentStatus(DAILY, [run("2027-01-19")], "2027-01-20", noon), "Worked");
  assert.equal(currentStatus(DAILY, [run("2027-01-18")], "2027-01-20", noon), "Late");
  assert.equal(currentStatus(DAILY, [run("2027-01-18", { result: "failed" })], "2027-01-20", noon), "Late");
  assert.equal(currentStatus(DAILY, [], "2027-01-20", noon), "Hasn't run yet");
});

test("a weekly automation is only late after a day it was due", () => {
  const history = [weekly("2027-01-04")];
  assert.equal(currentStatus(LECTURES, history, "2027-01-10", noon), "Worked");
  assert.equal(currentStatus(LECTURES, history, "2027-01-11", noon), "Worked");
  assert.equal(currentStatus(LECTURES, history, "2027-01-12", noon), "Late");
});

test("a missed monthly attempt is late", () => {
  assert.equal(currentStatus(LECTURES, [attempt(18, 1)], "2027-01-19", noon), "Not enough yet");
  assert.equal(currentStatus(LECTURES, [attempt(18, 1)], "2027-01-20", noon), "Late");
});

test("a run started by hand on the due day isn't late", () => {
  const history = [weekly("2027-01-11", { kind: null, trigger: "manual" }), weekly("2027-01-04")];
  assert.equal(currentStatus(LECTURES, history, "2027-01-12", noon), "Worked");
});

test("a daily automation runs tomorrow, or later today if it hasn't worked yet", () => {
  assert.equal(nextRun(DAILY, [run("2027-01-20")], "2027-01-20"), "tomorrow");
  assert.equal(nextRun(SYNC, [run("2027-01-19", { source: SYNC })], "2027-01-20"), "later today");
  assert.equal(nextRun(DAILY, [run("2027-01-20", { result: "failed" })], "2027-01-20"), "later today");
  assert.equal(nextRun(DAILY, [run("2027-01-20", { result: "failed", started_at: "2027-01-20T16:40:00Z" })], "2027-01-20"), "tomorrow");
  assert.equal(nextRun(DAILY, [], "2027-01-20"), "later today");
});

test("next run follows the weekly and monthly rules", () => {
  assert.equal(nextRun(LECTURES, [weekly("2027-01-04")], "2027-01-05"), "Mon, Jan 11, weekly check");
  assert.equal(nextRun(LECTURES, [weekly("2027-01-04")], "2027-01-11"), "later today, weekly check");
  assert.equal(nextRun(LECTURES, [weekly("2027-01-11")], "2027-01-17"), "tomorrow, attempt 1 of 5 for February");
  assert.equal(nextRun(LECTURES, [attempt(19, 2), attempt(18, 1)], "2027-01-19"), "tomorrow, attempt 3 of 5 for February");
  assert.equal(nextRun(LECTURES, [attempt(18, 1, 12)], "2027-01-18"), "Mon, Jan 25, weekly check");
  const used = [22, 21, 20, 19, 18].map((day, i) => attempt(day, 5 - i));
  assert.equal(nextRun(LECTURES, used, "2027-01-22"), "Mon, Jan 25, weekly check");
});

test("Dec 30's runs by hand leave a weekly check for the next day", () => {
  const history = [weekly("2026-12-30", { kind: null, trigger: "manual", details: { months: { "2027-01": 24 } } })];
  assert.equal(nextRun(LECTURES, history, "2026-12-30"), "tomorrow, weekly check");
});

test("times are in New York", () => {
  const late = run("2026-12-30", { finished_at: "2026-12-31T04:09:09Z" });
  assert.equal(whenText(late, "2026-12-30"), "Today, 11:09 PM");
  assert.equal(whenText(late, "2026-12-31"), "Yesterday, 11:09 PM");
  assert.equal(whenText(late, "2027-01-02"), "Wed, Dec 30, 11:09 PM");
});

test("a run is described in a line", () => {
  assert.equal(describeRun(run("2027-01-20"), noon), "Nothing new.");
  assert.equal(describeRun(run("2027-01-20", { added: 41, updated: 19, flagged: 1 }), noon), "41 added, 19 updated, 1 flagged.");
  assert.equal(describeRun(run("2027-01-20", { source: SYNC, added: 42, updated: 1, details: { removed: ["A", "B"] } }), noon), "42 added, 1 moved, 2 removed.");
  assert.equal(describeRun(attempt(19, 2), noon), "2 found for February. Nothing new.");
  assert.equal(describeRun(attempt(22, 5, 2, { result: "needs_attention" }), noon), "Only 2 found for February, after 5 attempts.");
  assert.equal(describeRun(run("2027-01-20", { result: "failed", details: { isBlocked: true } }), noon), "The site blocked it.");
  assert.equal(describeRun(run("2027-01-20", { result: "failed", details: { error: "x" } }), noon), "It stopped with an error.");
  assert.equal(describeRun(run("2027-01-20", { result: "needs_attention", details: { isLow: true } }), noon), "It found far fewer events than expected.");
});

test("a run says how it was started", () => {
  assert.deepEqual([run("2027-01-20"), run("2027-01-20", { trigger: "manual" }), weekly("2027-01-11"), attempt(19, 2)].map(runKind), ["Daily run", "Started by hand", "Weekly check", "Attempt 2 of 5 for February"]);
});

test("the last success skips runs that didn't work", () => {
  assert.equal(lastSuccess([attempt(19, 2), attempt(18, 1, 2, { result: "failed" }), weekly("2027-01-11")], noon)?.run_date, "2027-01-11");
  assert.equal(lastSuccess([run("2027-01-20", { result: "failed" })], noon), undefined);
});

test("changes are listed with readable dates, and empty lists are left out", () => {
  assert.deepEqual(changeLists(run("2027-01-20", { details: { added: [], flagged: ["Pratt & Moody (2027-02-09): missing"] } })), [{ label: "Flagged", lines: ["Pratt & Moody (Tue, Feb 9): missing"] }]);
});

test("the headline counts only what needs a look", () => {
  assert.equal(headline(["Worked", "Not enough yet", "Running"]), "All 3 are working.");
  assert.equal(headline(["Worked", "Failed", "Not enough yet"]), "1 of 3 needs a look.");
  assert.equal(headline(["Late", "Failed", "Worked"]), "2 of 3 need a look.");
});
