import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedForDays, blockedToday, isLowCount, shouldAlert, succeededToday, type Run } from "./run-history.ts";

const today = "2027-01-12";
const run = (run_date: string, changes: Partial<Run> = {}): Run => ({ id: 1, source: "x", run_date, started_at: "", finished_at: "", result: "succeeded", found: 100, alerted: false, details: {}, ...changes });
const low = { result: "needs_attention" as const, found: 40, details: { isLow: true } };

test("a count under half of the last good run is low", () => {
  assert.equal(isLowCount(49, [run("2027-01-11")], today), true);
  assert.equal(isLowCount(50, [run("2027-01-11")], today), false);
  assert.equal(isLowCount(1, [], today), false);
});

test("low and failed runs don't lower the bar, until a week has passed", () => {
  const history = [run("2027-01-11", low), run("2027-01-10", { result: "failed", found: null }), run("2027-01-09")];
  assert.equal(isLowCount(40, history, today), true);
  assert.equal(isLowCount(40, history, "2027-01-17"), false);
  assert.equal(isLowCount(40, [run("2027-01-11", { result: "needs_attention", details: { isBlocked: true } })], today), true);
});

const decide = (changes: Partial<Parameters<typeof shouldAlert>[0]>) => shouldAlert({ result: "succeeded", hasFlaggedCommitment: false, trigger: "schedule", history: [], today, ...changes });
test("a good run is quiet, unless a commitment was flagged", () => {
  assert.equal(decide({}), false);
  assert.equal(decide({ hasFlaggedCommitment: true }), true);
});

test("a failure alerts when the try before it failed too, once a day", () => {
  const failed = run(today, { result: "failed", found: null });
  assert.equal(decide({ result: "failed" }), false);
  assert.equal(decide({ result: "failed", history: [run("2027-01-11")] }), false);
  assert.equal(decide({ result: "failed", history: [failed] }), true);
  assert.equal(decide({ result: "failed", history: [run("2027-01-11", { result: null })] }), true);
  assert.equal(decide({ result: "failed", history: [{ ...failed, alerted: true }] }), false);
  assert.equal(decide({ result: "failed", trigger: "manual" }), true);
});

test("a low count alerts right away, once a day", () => {
  assert.equal(decide({ result: "needs_attention", history: [run("2027-01-11", { ...low, alerted: true })] }), true);
  assert.equal(decide({ result: "needs_attention", history: [run(today, { ...low, alerted: true })] }), false);
});

test("blocked pages count by day", () => {
  const blocked = (date: string) => run(date, { details: { isBlocked: true } });
  assert.equal(blockedToday([blocked(today)], today), true);
  assert.equal(blockedForDays([blocked("2027-01-11"), blocked("2027-01-10")], today), true);
  assert.equal(blockedForDays([blocked("2027-01-11"), run("2027-01-10")], today), false);
  assert.equal(succeededToday([run("2027-01-11")], today), false);
  assert.equal(succeededToday([run(today)], today), true);
});
