import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanLink, newPage, planImport, posterUrl, readFeed, SITE, splitTime, splitVenue, toListing, typeFor, type FeedEvent, type Listing } from "./black-linkup.ts";
import type { NotionPage } from "./notion-events.ts";

const event: FeedEvent = {
  title: "Poetry Night",
  date: "2027-01-06",
  city: "NYC",
  time: "7:00 PM – 9:00 PM",
  location: "Poise, Brooklyn (271 Malcolm X Blvd)",
  description: null,
  imageUrl: "/api/events/image?src=https%3A%2F%2Fimg.example.com%2Fa.jpg",
  ticketUrl: "https://tickets.example.com/e/poetry?utm_source=ig&fbclid=abc&t=series",
};

// What Notion sends back after a row is created.
const saved = (l: Listing, id = "11111111-2222-3333-4444-555555555555"): NotionPage => {
  const echo = (part: { text: { content: string } }) => ({ plain_text: part.text.content });
  const properties = Object.fromEntries(
    Object.entries(newPage(l).properties as NotionPage["properties"]).map(([name, p]) => [name, p.title ? { title: p.title.map(echo) } : p.rich_text ? { rich_text: p.rich_text.map(echo) } : p]),
  );
  return { id, properties };
};

test("splitTime handles ranges, late nights, open ends and TBA", () => {
  assert.deepEqual(splitTime("10:00 PM – 4:00 AM"), { start: "10:00 PM", end: "4:00 AM" });
  assert.deepEqual(splitTime("10:00 PM – -"), { start: "10:00 PM", end: null });
  assert.deepEqual(splitTime("12:00 PM"), { start: "12:00 PM", end: null });
  assert.deepEqual(splitTime("TBA – TBA"), { start: null, end: null });
  assert.deepEqual(splitTime(null), { start: null, end: null });
});

test("splitVenue separates the venue, borough and address", () => {
  assert.deepEqual(splitVenue("Poise, Brooklyn (271 Malcolm X Blvd)"), { venue: "Poise", address: "271 Malcolm X Blvd" });
  assert.deepEqual(splitVenue("Ace Hotel (The Lobby), Brooklyn"), { venue: "Ace Hotel (The Lobby)", address: null });
  assert.deepEqual(splitVenue("Studio Museum in Harlem, Manhattan"), { venue: "Studio Museum in Harlem", address: null });
  assert.deepEqual(splitVenue("Harlem Nights"), { venue: "Harlem Nights", address: null });
  assert.deepEqual(splitVenue("Venue TBA, NYC"), { venue: null, address: null });
  assert.deepEqual(splitVenue(null), { venue: null, address: null });
});

test("links lose their tracking and posters skip the proxy", () => {
  assert.equal(cleanLink(event.ticketUrl), "https://tickets.example.com/e/poetry?t=series");
  assert.equal(cleanLink("javascript:alert(1)"), null);
  assert.equal(cleanLink("not a link"), null);
  assert.equal(posterUrl(event.imageUrl), "https://img.example.com/a.jpg");
  assert.equal(posterUrl("https://www.eventbrite.com/_next/image?url=https%3A%2F%2Fimg.example.com%2Fb.jpg&w=940"), "https://img.example.com/b.jpg");
  assert.equal(posterUrl("https://img.example.com/c.jpg?w=1"), "https://img.example.com/c.jpg?w=1");
  assert.equal(posterUrl(null), null);
});

test("typeFor guesses from the title", () => {
  assert.equal(typeFor("For The Love Of The Art Open Mic"), "Storytelling");
  assert.equal(typeFor("Tea & Tingz: A Caribbean Book Club"), "Social");
  assert.equal(typeFor("Winter Jazz w/ Rico Jones"), "Concert");
  assert.equal(typeFor("BrownstoneJAZZ Sunday After Brunch Trio"), "Concert");
  assert.equal(typeFor("Damballa Sundays"), "Dance Night");
});

test("toListing fills what the feed has and notes the rest", () => {
  const l = toListing(event);
  assert.equal(l.neighborhood, "Bed-Stuy");
  assert.deepEqual(l.notes, ["Address: 271 Malcolm X Blvd."]);
  const door = toListing({ ...event, ticketUrl: null, noAdvancedTicketSales: true, location: "Somewhere New, Queens", description: "1 Main St, Queens, NY 11101. A party." });
  assert.equal(door.link, SITE);
  assert.equal(door.neighborhood, null);
  assert.equal(door.description, "A party.");
  assert.equal(door.notes[0], "Address: 1 Main St, Queens, NY 11101.");
  assert.equal(door.notes.length, 3);
});

test("readFeed keeps the city and dates asked for, without repeats", () => {
  const feed = [event, { ...event }, { ...event, city: "DC" }, { ...event, date: "2027-02-01" }];
  assert.equal(readFeed(feed, "NYC", "2027-01-01", "2027-01-31").length, 1);
});

test("readFeed stops if the site's format changed", () => {
  assert.throws(() => readFeed({ events: [] }, "NYC", "2027-01-01", "2027-01-31"), /may have changed/);
  assert.throws(() => readFeed([], "NYC", "2027-01-01", "2027-01-31"), /may have changed/);
  assert.throws(() => readFeed([event, { name: "x" }], "NYC", "2027-01-01", "2027-01-31"), /1 of 2/);
});

test("importing twice changes nothing", () => {
  const l = toListing(event);
  const plan = planImport([l], [saved(l)]);
  assert.deepEqual(plan, { create: [], update: [], unchanged: 1, elsewhere: [], missing: [] });
});

test("changed facts are updated, but edits made in Notion stay", () => {
  const before = toListing(event);
  const page = saved({ ...before, type: "Social", venue: "Poise Cafe", neighborhood: "Bushwick", description: "My note" });
  const { update } = planImport([toListing({ ...event, time: "8:00 PM – -", description: "Theirs" })], [page]);
  assert.deepEqual(Object.keys(update[0].properties), ["Start Time"]);
});

test("an uploaded poster is kept", () => {
  const l = toListing(event);
  const page = saved(l);
  page.properties["Poster or Image"] = { files: [{ file: { url: "https://files.example.com/mine.jpg" } }] };
  assert.equal(planImport([l], [page]).unchanged, 1);
});

test("a renamed event is matched by its link, and a dropped one is reported", () => {
  const l = toListing(event);
  const renamed = planImport([{ ...l, name: "Poetry Night: Winter" }], [saved(l)]);
  assert.equal(renamed.create.length, 0);
  assert.deepEqual(Object.keys(renamed.update[0].properties), ["Name"]);
  assert.deepEqual(planImport([], [saved(l)]).missing, ["Poetry Night (2027-01-06)"]);
});

test("a weekly event sharing one link stays one row per date", () => {
  const l = toListing(event);
  const plan = planImport([l, { ...l, date: "2027-01-13" }], [saved(l)]);
  assert.deepEqual(plan.create.map((e) => e.date), ["2027-01-13"]);
});

test("an event another source already added isn't added again", () => {
  const l = toListing(event);
  const page = saved(l);
  page.properties["Source"] = { select: { name: "The Moth" } };
  const plan = planImport([l], [page]);
  assert.equal(plan.create.length, 0);
  assert.equal(plan.elsewhere.length, 1);
  assert.deepEqual(plan.missing, []);
});
