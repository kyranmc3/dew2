import assert from "node:assert/strict";
import { test } from "node:test";
import { nameKey, newMemory, newPage, planImport, type Listing, type Memory, type Plan, type PlanInput, type SourceInfo } from "./import-plan.ts";
import type { NotionPage } from "./notion-events.ts";

const SITE = "https://source.example.com/";
const byName: SourceInfo = { name: "Black Link Up", fallbackLink: SITE, stableKeys: false, rowKey: (r) => nameKey({ name: r.name, date: r.event_date }) };
const byId: SourceInfo = { ...byName, name: "Baby's All Right", stableKeys: true, rowKey: (r) => r.link?.match(/(\d+)$/)?.[1] ?? null };

const listing = (changes: Partial<Listing> = {}, info = byName): Listing => {
  const l: Listing = {
    key: "",
    name: "Poetry Night",
    date: "2027-01-20",
    start: "7:00 PM",
    end: null,
    venue: "Poise",
    neighborhood: "Bed-Stuy",
    type: "Storytelling",
    format: null,
    featuring: null,
    price: 20,
    availability: "Available",
    link: "https://tickets.example.com/e/1",
    description: null,
    poster: "https://img.example.com/a.jpg?w=1",
    notes: [],
    status: null,
    ...changes,
  };
  return { ...l, key: changes.key ?? (info.stableKeys ? "1" : nameKey(l)) };
};

// What Notion sends back for a saved row.
const page = (l: Listing, id = "page-1", info = byName): NotionPage => {
  const echo = (part: { text: { content: string } }) => ({ plain_text: part.text.content });
  const properties = Object.entries(newPage(l, info).properties as NotionPage["properties"]).map(([name, p]) => [name, p.title ? { title: p.title.map(echo) } : p.rich_text ? { rich_text: p.rich_text.map(echo) } : p]);
  return { id, properties: Object.fromEntries(properties) };
};
const remembered = (l: Listing, id: string | null = "page-1", changes: Partial<Memory> = {}): Memory => ({ id: 7, ...newMemory(l, id, null), ...changes });
const plan = (input: Partial<PlanInput>): Plan => planImport({ info: byName, listings: [], memory: [], pages: [], today: "2027-01-05", last: "2027-03-07", isComplete: true, ...input });
const quiet = (p: Plan) => p.create.length + p.update.length + p.flagged.length + p.kept.length === 0;

test("a new event is added, and a second run changes nothing", () => {
  const l = listing();
  assert.deepEqual(plan({ listings: [l] }).create, [l]);
  const again = plan({ listings: [l], memory: [remembered(l)], pages: [page(l)] });
  assert.ok(quiet(again));
  assert.equal(again.unchanged, 1);
});

test("an added event links to the source's site when it has no link", () => {
  const l = listing({ link: null });
  assert.deepEqual(newPage(l, byName).properties["Source Link"], { url: SITE });
  assert.equal("Featuring" in newPage(l, byName).properties, false);
  const linked = plan({ listings: [listing()], memory: [remembered(l)], pages: [page(l)] });
  assert.deepEqual(Object.keys(linked.update[0].properties), ["Source Link"]);
});

test("a change at the source is copied when Notion wasn't edited", () => {
  const before = listing();
  const now = listing({ start: "8:00 PM", price: 25, availability: "Waitlist", poster: "https://img.example.com/b.jpg" });
  const { update, kept } = plan({ listings: [now], memory: [remembered(before)], pages: [page(before)] });
  assert.deepEqual(Object.keys(update[0].properties).sort(), ["Availability", "Poster or Image", "Price", "Start Time"]);
  assert.equal(update[0].memory.last_seen.start, "8:00 PM");
  assert.deepEqual(kept, []);
});

test("an edit made in Notion stays, whether or not the source changes", () => {
  const before = listing();
  const edited = page({ ...before, name: "Poetry with friends", start: "6:30 PM", price: null });
  assert.ok(quiet(plan({ listings: [before], memory: [remembered(before)], pages: [edited] })));
  const now = listing({ start: "8:00 PM", price: 25 });
  const first = plan({ listings: [now], memory: [remembered(before)], pages: [edited] });
  assert.deepEqual(first.update, []);
  assert.equal(first.kept.length, 2);
  // The difference is only reported once.
  assert.ok(quiet(plan({ listings: [now], memory: first.remember, pages: [edited] })));
});

test("editing one detail doesn't stop the others from updating", () => {
  const before = listing();
  const { update } = plan({ listings: [listing({ start: "8:00 PM", availability: "Waitlist" })], memory: [remembered(before)], pages: [page({ ...before, start: "6:30 PM" })] });
  assert.deepEqual(Object.keys(update[0].properties), ["Availability"]);
});

test("a blank from the source erases nothing, even later", () => {
  const before = listing();
  const blank = plan({ listings: [listing({ price: null, start: null })], memory: [remembered(before)], pages: [page(before)] });
  assert.ok(quiet(blank));
  assert.equal(blank.remember[0].last_seen.price, 20);
  const back = plan({ listings: [listing({ price: 30 })], memory: blank.remember, pages: [page(before)] });
  assert.deepEqual(Object.keys(back.update[0].properties), ["Price"]);
});

test("details that arrive later fill in the blanks", () => {
  const before = listing({ price: null, start: null, featuring: null });
  const { update } = plan({ listings: [listing({ featuring: "A, B" })], memory: [remembered(before)], pages: [page(before)] });
  assert.deepEqual(Object.keys(update[0].properties).sort(), ["Featuring", "Price", "Start Time"]);
});

test("the same time or tracked link written differently isn't an edit", () => {
  const before = listing();
  const { update } = plan({ listings: [listing({ start: "8 PM" })], memory: [remembered(before)], pages: [page({ ...before, start: "19:00", link: `${before.link}?utm_source=x` })] });
  assert.deepEqual(Object.keys(update[0].properties), ["Start Time"]);
});

test("an uploaded poster is kept", () => {
  const before = listing();
  const mine = page(before);
  mine.properties["Poster or Image"] = { files: [{ file: { url: "https://files.example.com/mine.jpg" } }] };
  const { update, kept } = plan({ listings: [listing({ poster: "https://img.example.com/b.jpg" })], memory: [remembered(before)], pages: [mine] });
  assert.deepEqual(update, []);
  assert.equal(kept.length, 1);
});

test("an event deleted in Notion isn't added again, even if it changes or is renamed", () => {
  const before = listing();
  for (const now of [before, listing({ start: "9:00 PM" }), listing({ name: "Poetry Night: Winter" })]) {
    const p = plan({ listings: [now], memory: [remembered(before)], pages: [] });
    assert.ok(quiet(p));
    assert.equal(p.deleted, 1);
  }
});

test("a renamed event is matched by its link", () => {
  const before = listing();
  const now = listing({ name: "Poetry Night: Winter" });
  const { create, update } = plan({ listings: [now], memory: [remembered(before)], pages: [page(before)] });
  assert.deepEqual(create, []);
  assert.deepEqual(Object.keys(update[0].properties), ["Name"]);
  assert.equal(update[0].memory.id, 7);
  assert.equal(update[0].memory.source_key, now.key);
});

test("a one-off event that moves keeps its row", () => {
  const before = listing();
  const { create, update } = plan({ listings: [listing({ date: "2027-02-03" })], memory: [remembered(before)], pages: [page(before)] });
  assert.deepEqual(create, []);
  assert.deepEqual(update[0].properties, { Date: { date: { start: "2027-02-03" } } });
});

test("a series that drops one date and adds another isn't a move", () => {
  const [a, b, c] = ["2027-01-20", "2027-01-27", "2027-02-03"].map((date) => listing({ date }));
  const p = plan({ listings: [b, c], memory: [remembered(a, "page-a"), remembered(b, "page-b", { id: 8 })], pages: [page(a, "page-a"), page(b, "page-b")] });
  assert.deepEqual(p.create.map((l) => l.date), ["2027-02-03"]);
  assert.deepEqual(p.update, []);
});

test("a show with a stable id keeps its row through a new name, date and link", () => {
  const before = listing({ link: "https://x.example.com/old/1" }, byId);
  const now = listing({ name: "New Name", date: "2027-04-01", link: "https://x.example.com/new/1" }, byId);
  const { create, update } = plan({ info: byId, last: null, listings: [now], memory: [remembered(before)], pages: [page(before, "page-1", byId)] });
  assert.deepEqual(create, []);
  assert.deepEqual(Object.keys(update[0].properties).sort(), ["Date", "Name", "Source Link"]);
});

test("a dropped event is flagged once, after two runs, and never changed", () => {
  const l = listing();
  const pages = [page(l)];
  const first = plan({ memory: [remembered(l)], pages });
  assert.deepEqual(first.flagged, []);
  assert.equal(first.remember[0].missed_runs, 1);
  const second = plan({ memory: first.remember, pages });
  assert.deepEqual(second.flagged.map((f) => f.flag), ["missing"]);
  assert.deepEqual([second.create, second.update], [[], []]);
  assert.deepEqual(plan({ memory: second.remember, pages }).flagged, []);
  // It starts over if the event comes back.
  const back = plan({ listings: [l], memory: second.remember, pages });
  assert.equal(back.remember[0].missed_runs, 0);
  assert.equal(back.remember[0].flag, null);
});

test("a short read, a past or same-day event, and a deleted event aren't counted as dropped", () => {
  const l = listing();
  assert.deepEqual(plan({ memory: [remembered(l)], pages: [page(l)], isComplete: false }).remember, []);
  assert.deepEqual(plan({ memory: [remembered(l)], pages: [page(l)], today: l.date }).remember, []);
  assert.deepEqual(plan({ memory: [remembered(l)], pages: [page(l)], last: "2027-01-10" }).remember, []);
  assert.deepEqual(plan({ memory: [remembered(l)], pages: [] }).remember, []);
});

test("postponed events are flagged once, and new ones aren't added", () => {
  const l = listing();
  const postponed = listing({ status: "postponed" });
  assert.deepEqual(plan({ listings: [postponed] }).create, []);
  const first = plan({ listings: [postponed], memory: [remembered(l)], pages: [page(l)] });
  assert.deepEqual(first.flagged.map((f) => f.flag), ["postponed"]);
  assert.deepEqual(plan({ listings: [postponed], memory: first.remember, pages: [page(l)] }).flagged, []);
});

test("the first run links existing rows without changing them", () => {
  const l = listing();
  const p = plan({ listings: [l], pages: [page({ ...l, start: "6:00 PM", type: "Social" })] });
  assert.deepEqual([p.create, p.update], [[], []]);
  assert.equal(p.linked, 1);
  assert.equal(p.kept.length, 1);
  assert.equal(p.remember[0].last_seen.start, "7:00 PM");
});

test("a row dew can't find at the source is watched, then linked if it turns up", () => {
  const l = listing({}, byId);
  const mine = page({ ...l, link: null }, "page-1", byId);
  const input = { info: byId, last: null, pages: [mine] };
  const first = plan(input);
  assert.equal(first.remember[0].missed_runs, 1);
  assert.deepEqual(plan({ ...input, memory: first.remember }).flagged.map((f) => f.flag), ["missing"]);
  const found = plan({ ...input, listings: [l], memory: first.remember.map((m) => ({ ...m, id: 7 })) });
  assert.deepEqual(found.create, []);
  assert.equal(found.linked, 1);
  assert.equal(found.remember.length, 1);
  assert.equal(found.remember[0].id, 7);
});

test("an event another source already added isn't added again", () => {
  const l = listing();
  const p = plan({ listings: [l], pages: [page(l, "page-1", { ...byName, name: "The Moth" })] });
  assert.deepEqual(p.create, []);
  assert.equal(p.elsewhere.length, 1);
  // Still true if the other source's row is deleted later.
  assert.ok(quiet(plan({ listings: [l], memory: p.remember })));
});

test("two events with the same name and date stay separate", () => {
  const early = listing({ key: "1", link: "https://x.example.com/a/1" }, byId);
  const late = listing({ key: "2", link: "https://x.example.com/a/2", start: "10:00 PM" }, byId);
  const p = plan({ info: byId, last: null, listings: [early, late], pages: [page(early, "page-1", byId), page(late, "page-2", byId)] });
  assert.deepEqual(p.create, []);
  assert.deepEqual(p.remember.map((m) => m.notion_page_id), ["page-1", "page-2"]);
  assert.deepEqual(p.kept, []);
});

const trusting: SourceInfo = { ...byId, trustAvailability: true };
test("availability can come from the source when a row is first linked, and nothing else does", () => {
  const mine = page(listing({ start: "6:00 PM", availability: "Available" }, byId), "page-1", byId);
  const now = listing({ availability: "Sold Out" }, byId);
  const first = plan({ info: trusting, listings: [now], pages: [mine] });
  assert.deepEqual(first.update[0].properties, { Availability: { select: { name: "Sold Out" } } });
  assert.deepEqual([first.create.length, first.linked, first.remember.length, first.kept.length], [0, 1, 0, 1]);
  assert.deepEqual(plan({ info: byId, listings: [now], pages: [mine] }).update, []);
  // After that, a hand edit wins again.
  const edited = page({ ...now, availability: "Waitlist" }, "page-1", byId);
  assert.deepEqual(plan({ info: trusting, listings: [listing({ availability: "Available" }, byId)], memory: [{ ...first.update[0].memory, id: 7 }], pages: [edited] }).update, []);
  // If the source says nothing, Notion's version stays.
  assert.deepEqual(plan({ info: trusting, listings: [listing({ availability: null }, byId)], pages: [mine] }).update, []);
});

test("events in a gap the source can't show aren't counted as dropped", () => {
  const l = listing();
  const gaps = [{ from: "2027-01-20", to: "2027-01-31" }];
  assert.deepEqual(plan({ memory: [remembered(l)], pages: [page(l)], gaps }).remember, []);
  assert.deepEqual(plan({ pages: [page(l)], gaps }).remember, []);
  assert.equal(plan({ memory: [remembered(l)], pages: [page(l)], gaps: [{ from: "2027-01-21", to: "2027-01-31" }] }).remember.length, 1);
});

test("a new start time keeps the row, even when the key and link include the time", () => {
  const timed: SourceInfo = { ...byName, rowKey: (r) => `${r.event_date} ${r.start_time} ${r.name}` };
  const at = (time: string) => listing({ key: `2027-01-20 ${time} Poetry Night`, start: time, link: `https://tickets.example.com/e?at=${time}` });
  const moved = plan({ info: timed, listings: [at("20:00")], memory: [remembered(at("19:00"))], pages: [page(at("19:00"))] });
  assert.deepEqual([moved.create.length, moved.update.length], [0, 1]);
  assert.deepEqual(Object.keys(moved.update[0].properties).sort(), ["Source Link", "Start Time"]);
  // With two on the same day, a new one is only an addition.
  const both = plan({ info: timed, listings: [at("11:00"), at("13:00")], memory: [remembered(at("11:00"))], pages: [page(at("11:00"))] });
  assert.deepEqual([both.create.length, both.unchanged], [1, 1]);
});
