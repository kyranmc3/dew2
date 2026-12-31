import assert from "node:assert/strict";
import { test } from "node:test";
import { newMemory, newPage, planImport } from "./import-plan.ts";
import type { NotionPage } from "./notion-events.ts";
import { availabilityFor, readFeed, readRecessGrove, recessGrove, toListing, type Session } from "./recess-grove.ts";

const today = "2027-01-05";
const session = (changes: Partial<Session> = {}): Session => ({ d: "2027-01-22", t: "18:00", n: "Hardwood serving board [regular format]", w: "Corey", p: 95, m: "Woodworking", url: "https://www.recessgrove.com/serving-board", img: "https://images.example.com/board.jpg?format=1500w#40", b: true, sa: 2, fr: false, part: null, cad: null, generated_at: "2027-01-05T03:04:09Z", ...changes });
const feed = (...sessions: unknown[]) => sessions.map((s) => JSON.stringify(s)).join("\n");

test("a session becomes a listing", () => {
  const l = toListing(session());
  assert.deepEqual([l.key, l.name, l.start, l.price, l.type, l.format, l.availability, l.featuring], ["2027-01-22 18:00 hardwoodservingboard", "Hardwood serving board", "6:00 PM", 95, "Class", "Drop-In", "Few Left", "Corey"]);
  assert.equal(l.poster, "https://images.example.com/board.jpg?format=1500w");
});

test("seats and booking links set the availability", () => {
  const cases: [Partial<Session>, string][] = [
    [{ sa: 0 }, "Sold Out"],
    [{ sa: "0" }, "Sold Out"],
    [{ sa: 3 }, "Few Left"],
    [{ sa: 4 }, "Available"],
    [{ sa: null }, "Available"],
    [{ sa: null, b: false }, "Not On Sale"],
    [{ sa: null, b: "false" }, "Not On Sale"],
  ];
  for (const [changes, expected] of cases) assert.equal(availabilityFor(session(changes)), expected);
});

test("free, unpriced and multi-week sessions are told apart", () => {
  assert.equal(toListing(session({ p: null, fr: true })).price, 0);
  assert.equal(toListing(session({ p: null })).price, null);
  const course = toListing(session({ n: "Gouache for Beginners (Series) 1/3", part: "1/3" }));
  assert.deepEqual([course.name, course.format, course.notes], ["Gouache for Beginners (Series)", "Course", ["Part 1 of 3."]]);
  assert.equal(toListing(session({ n: "Romance: A Writing Seminar (1/4)", part: "1/4" })).name, "Romance: A Writing Seminar");
  assert.equal(toListing(session({ n: "Foundations I", cad: "weekly" })).format, "Course");
  assert.equal(toListing(session({ n: "Mural & Mingle", m: "Fiber" })).type, "Social");
});

test("sessions without a photo or link use the logo and the calendar", () => {
  const l = toListing(session({ img: null, url: null, b: false }));
  const { properties } = newPage(l, recessGrove) as { properties: NotionPage["properties"] };
  assert.equal(properties["Poster or Image"].files[0].external.url, recessGrove.fallbackPoster);
  assert.equal(properties["Source Link"].url, recessGrove.fallbackLink);
  // A photo that arrives later replaces the logo, because nobody chose the logo by hand.
  const page: NotionPage = { id: "p", properties: { ...properties, Name: { title: [{ plain_text: l.name }] }, "Start Time": { rich_text: [{ plain_text: "6:00 PM" }] }, Venue: { rich_text: [{ plain_text: "Recess Grove" }] }, Featuring: { rich_text: [{ plain_text: "Corey" }] } } };
  const { update } = planImport({ info: recessGrove, listings: [toListing(session({ sa: 9 }))], memory: [{ id: 1, ...newMemory(l, "p", null) }], pages: [page], today, last: null, isComplete: true });
  assert.deepEqual(Object.keys(update[0].properties).sort(), ["Availability", "Poster or Image", "Source Link"]);
});

test("the feed can be a list or one line each, and past sessions are left out", () => {
  const rows = [session(), session({ d: "2027-01-04" }), session()];
  assert.equal(readFeed(feed(...rows), today).length, 1);
  assert.equal(readFeed(JSON.stringify(rows), today).length, 1);
});

test("a feed that changed or went stale stops the run", () => {
  assert.throws(() => readFeed("<html>", today), /couldn't be read/);
  assert.throws(() => readFeed("[]", today), /may have changed/);
  assert.throws(() => readFeed(feed(session(), { title: "x" }), today), /1 of 2/);
  assert.throws(() => readFeed(feed(session()), "2027-01-20"), /hasn't been updated since 2027-01-05/);
});

test("the feed's address comes from the page", async () => {
  const urls: string[] = [];
  const get = (page: string) => async (url: string) => (urls.push(url), { status: 200, body: url.includes("google") ? feed(session()) : page });
  assert.equal((await readRecessGrove(today, get('const F="https://script.google.com/macros/s/abc_1-2/exec"'), async () => {})).length, 1);
  assert.equal(urls[1], "https://script.google.com/macros/s/abc_1-2/exec");
  await assert.rejects(readRecessGrove(today, get("no feed"), async () => {}), /no feed/);
  await assert.rejects(readRecessGrove(today, async () => ({ status: 403, body: "" }), async () => {}), /returned 403/);
});
