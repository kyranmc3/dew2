import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_STATE, type WeekEvent, type WeekInfo, type WeekState } from "../weeks/types.ts";
import { answerWent, applicable, asksBad, asksGood, headline, sameAttendance, summary, type Logs } from "./questions.ts";
import { leftToLog, logQueue, nextToLog, nextUp, passedPlan } from "./queue.ts";

const went = (extra = {}) => ({ ...answerWent(undefined, true), ...extra });
const missed = (extra = {}) => ({ ...answerWent(undefined, false), ...extra });

test("the rating decides whether good, bad or both are asked", () => {
  const asked = [null, 1, 2, 3, 4, 5].map((rating) => [asksGood(went({ rating })), asksBad(went({ rating }))]);
  assert.deepEqual(asked, [[false, false], [false, true], [false, true], [true, true], [true, false], [true, false]]);
  assert.equal(asksGood(missed({ rating: 5 })), false);
});

test("only answers to questions that apply are saved", () => {
  const all = went({ rating: 5, again: "yes", company: "solo", metSomeone: true, good: ["topic", "other"], goodOther: " The host ", bad: ["price"], badOther: "x", reasons: ["work"], note: " Fun " });
  const saved = applicable(all);
  assert.deepEqual([saved.good, saved.goodOther, saved.bad, saved.badOther, saved.reasons, saved.note], [["topic", "other"], "The host", [], "", [], "Fun"]);
  const no = applicable(answerWent(all, false));
  assert.deepEqual([no.rating, no.again, no.company, no.metSomeone, no.good, no.reasons, no.note], [null, null, null, false, [], ["work"], "Fun"]);
  assert.equal(answerWent(answerWent(all, false), true).rating, 5);
  assert.equal(applicable(went({ rating: 4, good: ["topic"], goodOther: "left over" })).goodOther, "");
});

test("hidden answers don't count as a change", () => {
  assert.equal(sameAttendance(went({ reasons: ["work"] }), went()), true);
  assert.equal(sameAttendance(went({ rating: 4 }), went()), false);
  assert.equal(sameAttendance(undefined, went()), false);
  assert.equal(sameAttendance(undefined, undefined), true);
});

test("the headline is always kind", () => {
  assert.equal(headline(went()), "Woohoo!");
  assert.equal(headline(went({ rating: 3 })), "Woohoo!");
  assert.equal(headline(went({ rating: 2 })), "Thanks for giving it a try.");
  assert.equal(headline(missed()), "No worries, it happens.");
  assert.equal(headline(missed({ reasons: ["different_event"] })), "You still got out. Nice!");
});

test("the summary is short, and empty when nothing optional was answered", () => {
  assert.equal(summary(went({ rating: 4, company: "solo", metSomeone: true })), "Liked it · Solo · Met someone new");
  assert.equal(summary(went()), "");
  assert.equal(summary(missed({ reasons: ["work", "other"], reasonsOther: "Snow" })), "Work, Snow");
  assert.equal(summary(missed({ reasons: ["other"] })), "Other");
});

const event = (id: string, date: string, extra = {}) => ({ id, date, name: id, start: null, end: null, img: null, removed: false, ...extra }) as WeekEvent;
const week = (start: string, events: WeekEvent[], committed: string[], extra: Partial<WeekState> = {}) => ({
  week: { start, days: [], isReady: true, dayNotes: {} } as WeekInfo,
  events,
  state: { ...EMPTY_STATE, saved: true, ranking: committed, plan: Object.fromEntries(committed.map((id) => [id, { booking: null }])), ...extra },
});
const TODAY = "2027-01-08"; // a Friday
const weeks = [
  week("2026-11-09", [event("tue", "2026-11-10"), event("no", "2026-11-11"), event("thu", "2026-11-12")], ["thu", "tue"]),
  week("2026-11-16", [event("skipped", "2026-11-17")], ["skipped"], { skipped: true }),
  week("2026-11-30", [event("dec", "2026-12-02")], ["dec"]),
  week("2027-01-04", [event("last night", "2027-01-07"), event("tonight", "2027-01-08")], ["last night", "tonight"]),
  week("2027-01-11", [event("soon", "2027-01-12")], ["soon"]),
];

test("dew asks from the day after, only about commitments, and never in a skipped week", () => {
  assert.deepEqual(passedPlan(weeks[3].events, weeks[3].state, TODAY).map((e) => e.id), ["last night"]);
  assert.deepEqual(passedPlan(weeks[3].events, weeks[3].state, "2027-01-07"), []);
  assert.deepEqual(passedPlan(weeks[1].events, weeks[1].state, TODAY), []);
});

test("the queue is newest week first, in date order within a week", () => {
  const queue = logQueue(weeks, TODAY);
  assert.deepEqual(queue.map((q) => q.event.id), ["last night", "dec", "tue", "thu"]);
  assert.deepEqual(queue.map((q) => q.past), [false, true, true, true]);
});

test("Next visits every unlogged event once, then stops", () => {
  const queue = logQueue(weeks, TODAY);
  const logs: Logs = {};
  const visited = [];
  let id: string | undefined = "dec";
  while (id) {
    visited.push(id);
    logs[id] = went();
    id = nextToLog(queue, logs, id)?.id;
  }
  assert.deepEqual(visited, ["dec", "tue", "thu", "last night"]);
  assert.equal(leftToLog(queue, {}), 3);
  assert.equal(leftToLog(queue, logs), 0);
});

test("next up is the next plan, or else a week to choose from", () => {
  assert.equal(nextUp(weeks, TODAY)?.title, "tonight");
  assert.equal(nextUp(weeks, "2027-01-09")?.href, "/weeks/2027-01-11");
  const open = week("2027-01-11", [event("maybe", "2027-01-12")], [], { saved: false });
  assert.deepEqual(nextUp([weeks[2], open], "2027-01-09"), { href: "/weeks/2027-01-11", title: "Week of Jan 11", detail: "Pick something to do", img: null });
  assert.equal(nextUp([weeks[2]], TODAY), null);
});
