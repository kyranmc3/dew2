import assert from "node:assert/strict";
import { test } from "node:test";
import { posterUrl, readFeed, splitTime, splitVenue, toListing, typeFor, type FeedEvent } from "./black-linkup.ts";
import { cleanLink } from "./import-plan.ts";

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
  assert.equal(door.link, null);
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
  const mostlyFine = [...Array.from({ length: 30 }, (_, i) => ({ ...event, title: `Night ${i}` })), { name: "x" }, null].slice(0, 31);
  assert.equal(readFeed(mostlyFine, "NYC", "2027-01-01", "2027-01-31").length, 30);
});
