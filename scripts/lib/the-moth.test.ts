import assert from "node:assert/strict";
import { test } from "node:test";
import { newMemory, type Memory } from "./import-plan.ts";
import { dateFrom, LISTING, readListing, readShow, readTheMoth, theMoth } from "./the-moth.ts";

const today = "2026-12-30";
const card = (slug: string, day: string, name: string, venue: string, button: string) => `
  <div class="link-card group"><div><img srcset="https://img.example.com/${slug}.jpg?w=400&amp;h=300 400w, https://img.example.com/${slug}.jpg?w=3000&amp;h=2250 3000w">
  <a href="https://www.themoth.org/tickets/upcoming-events?eventType=storyslam">StorySLAM</a>
  <div class="flex-1"><div><span class="font-bold">${day}</span> <span class="x">Brooklyn, NY</span></div>
  <div><h2 class="t">${name}</h2><p class="mt"><span><svg></svg></span> ${venue}</p></div>
  <a href="https://tickets.example.com">${button}</a></div></div></div>
  <a href="https://www.themoth.org/tickets/${slug}" aria-label="${name}"></a></div>`;
const list = (count: number, ...cards: string[]) => `<p>${count} results</p>${cards.join("")}`;
const signs = card("signs-nyc", "Wed Jan 6", "Signs", "Bell House (21+)", "Buy Tickets");
const ouch = card("ouch", "Wed Jan 27", "Ouch", "Bell House (21+)", "On sale Wed January 6, 3PM EST");
const slam = card("-7", "Thu May 6", "New York GrandSLAM &amp; Friends", "Crown Hill Theatre", "On Sale Soon");
const show = `<h1>Signs</h1><p>Doors Open: 7:00pm</p><p>Stories Begin: 8:00pm</p><h3>Location</h3><p>Bell House (21+)</p><p>149 7th St</p><p>Brooklyn, NY 11215</p>`;

test("dates get their year from the weekday", () => {
  assert.equal(dateFrom("Wed Dec 30", today), "2026-12-30");
  assert.equal(dateFrom("Wed Jan 6", today), "2027-01-06");
  assert.equal(dateFrom("Thu Jan 6", today), null);
  assert.equal(dateFrom("Soon", today), null);
});

test("the listing gives each show's date, venue and availability", () => {
  const { listings, gaps } = readListing(list(3, slam, signs, ouch), today);
  assert.deepEqual(listings.map((l) => [l.key, l.date, l.venue, l.neighborhood, l.availability]), [
    ["signs-nyc", "2027-01-06", "Bell House", "Gowanus", "Available"],
    ["ouch", "2027-01-27", "Bell House", "Gowanus", "Not On Sale"],
    ["-7", "2027-05-06", "Crown Hill Theatre", "Crown Heights", "Not On Sale"],
  ]);
  assert.equal(listings[2].name, "New York GrandSLAM & Friends");
  assert.equal(listings[0].poster, "https://img.example.com/signs-nyc.jpg?w=3000&h=2250");
  assert.deepEqual(listings[1].notes, ["Tickets go on sale Wed January 6, 3PM.", "21+."]);
  assert.deepEqual(gaps, []);
  assert.equal(readListing(list(1, card("a", "Wed Jan 6", "A", "B", "Sold Out")), today).listings[0].availability, "Sold Out");
});

test("shows past the end of a cut-off list aren't missing", () => {
  assert.deepEqual(readListing(list(9, signs, ouch), today).gaps, [{ from: "2027-01-27", to: "9999-12-31" }]);
});

test("a listing that changed stops the run", () => {
  assert.throws(() => readListing("<html></html>", today), /may have changed/);
  assert.throws(() => readListing(list(2, signs, card("x", "Someday", "X", "Y", "Buy Tickets")), today), /1 of 2/);
});

test("a show's page gives its times and address", () => {
  assert.deepEqual(readShow(show), { start: "8:00 PM", notes: ["Doors 7:00 PM.", "Address: 149 7th St, Brooklyn, NY 11215."] });
  assert.equal(readShow("<p>Please wait</p>"), null);
});

const remembered = (key: string, start: string | null): Memory => ({ ...newMemory(readListing(list(3, signs, ouch, slam), today).listings.find((l) => l.key === key)!, key, "2026-12-28"), last_seen: { start } });
const site = (pages: Record<string, { status: number; body: string }>) => {
  const opened: string[] = [];
  return { opened, get: async (url: string) => (opened.push(url.split("/").at(-1)!), pages[url.split("/").at(-1)!] ?? { status: 200, body: url === LISTING ? list(3, signs, ouch, slam) : show }) };
};

test("only new shows, and ones still without a time, are opened", async () => {
  const { opened, get } = site({});
  const read = await readTheMoth({ memory: [remembered("signs-nyc", "8:00 PM"), remembered("-7", null)], today }, get, async () => {});
  assert.deepEqual(opened.slice(1), ["ouch", "-7"]);
  assert.deepEqual(read.listings.map((l) => l.start), [null, "8:00 PM", "8:00 PM"]);
  assert.ok(read.listings[1].notes.includes("Tickets go on sale Wed January 6, 3PM."));
  assert.deepEqual([...read.checkedOn.keys()], ["ouch", "-7"]);
});

test("being refused stops the run without losing the listing", async () => {
  const { opened, get } = site({ "signs-nyc": { status: 429, body: "" } });
  const read = await readTheMoth({ memory: [], today }, get, async () => {});
  assert.equal(opened.length, 2);
  assert.equal(read.blockedBy, "status 429");
  assert.equal(read.listings.length, 3);
});

test("rows already in Notion are matched by their page", () => {
  assert.equal(theMoth.rowKey({ link: "https://www.themoth.org/tickets/-5" } as never), "-5");
});
