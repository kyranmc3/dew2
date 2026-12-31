import assert from "node:assert/strict";
import { test } from "node:test";
import { newMemory, type Memory } from "./import-plan.ts";
import { lecturesOnTap, monthPages, readLecturesOnTap, readMonth, readTalk, SITE, talkName } from "./lectures-on-tap.ts";

const today = "2027-01-11";
const january = "https://www.eventbrite.com/cc/lectures-on-tap-nyc-january-2027-4895025";
const february = "https://www.eventbrite.com/cc/lectures-on-tap-nyc-february-2027-4899999";
const link = (id: string) => `https://www.eventbrite.com/e/lectures-on-tap-talk-tickets-${id}`;
const event = (id: string, date: string) => ({ id, name: { text: `Lectures on Tap - "Talk ${id}"` }, url: link(id), start: { local: `${date}T18:30:00` }, end: { local: `${date}T20:30:00` }, logo: { original: { url: `https://img.example.com/${id}` } } });
const month = (events: unknown[], has_more_items = false) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { deep: [{ events_in_collection: { upcoming: { pagination: { has_more_items }, events }, past: { events: [{}] } } }] } })}</script>`;
const talk = (sales: string, extra = {}) =>
  `<script type="application/ld+json">{"@type":"WebPage"}</script><script type="application/ld+json">${JSON.stringify({ startDate: "2027-01-20T18:30:00-05:00", eventStatus: "https://schema.org/EventScheduled", location: { name: "SoHo" }, offers: [{ lowPrice: "41.32", availability: "InStock" }], ...extra })}</script>
  <p>🎤 Speaker: Professor Ada Lovelace, PhD</p><script>{"salesStatus":{"salesStatus":"${sales}","message":null}}</script>`;

test("titles lose the series name and quotes", () => {
  assert.equal(talkName('Lectures on Tap-"Gaslighting 101: How to Spot it"'), "Gaslighting 101: How to Spot it");
  assert.equal(talkName("Lectures on Tap - “Modern Screenplays”"), "Modern Screenplays");
  assert.equal(talkName("Lectures on Tap - Creatine to Collagen"), "Creatine to Collagen");
  assert.equal(talkName('"Why" and "How"'), 'Why" and "How');
});

test("month pages are found with their month", () => {
  assert.deepEqual(monthPages(`<a href="${january}?x=1"><a href="${january}"><a href="https://www.eventbrite.com/cc/special-1">`), [
    { url: january, month: "2027-01" },
    { url: "https://www.eventbrite.com/cc/special-1", month: null },
  ]);
});

test("a month page lists its talks, and says when it was cut off", () => {
  const { listings, gaps } = readMonth(month([event("2000000001", "2027-01-20"), event("2000000002", "2027-01-05")], true), "2027-01", today);
  assert.deepEqual(listings.map((l) => [l.key, l.name, l.start, l.end]), [["2000000001", "Talk 2000000001", "6:30 PM", "8:30 PM"]]);
  assert.deepEqual(gaps, [{ from: "2027-01-20", to: "2027-01-31" }]);
  assert.deepEqual(readMonth(month([]), "2027-01", today), { listings: [], gaps: [] });
});

test("a month page that changed stops the run", () => {
  assert.throws(() => readMonth("<html></html>", "2027-01", today), /may have changed/);
  assert.throws(() => readMonth(month([{ id: "1" }]), "2027-01", today), /1 of 1/);
});

test("a talk's page gives its availability, price, speaker and area", () => {
  assert.deepEqual(readTalk(talk("sold_out")), { neighborhood: "SoHo", featuring: "Ada Lovelace, PhD", price: 41.32, availability: "Sold Out", status: null });
  assert.equal(readTalk(talk("on_sale"))!.availability, "Available");
  assert.equal(readTalk(talk("not_yet_on_sale"))!.availability, "Not On Sale");
  assert.equal(readTalk(talk("something_new"))!.availability, null);
  assert.equal(readTalk(talk("on_sale", { eventStatus: "https://schema.org/EventCancelled" }))!.status, "cancelled");
  assert.equal(readTalk("<p>Just a moment</p>"), null);
});

const events = [event("2000000001", "2027-01-20"), event("2000000002", "2027-01-21"), event("2000000003", "2027-02-03")];
const site = (pages: Record<string, string> = {}) => {
  const opened: string[] = [];
  const all: Record<string, string> = { [SITE]: `<a href="https://www.eventbrite.com/cc/lectures-on-tap-nyc-december-2026-4889485"><a href="${january}"><a href="${february}">`, [january]: month(events.slice(0, 2)), [february]: month(events.slice(2)), ...pages };
  return { opened, get: async (url: string) => (opened.push(url), { status: 200, body: all[url] ?? talk("on_sale") }) };
};
const remembered = (id: string, availability: string): Memory => {
  const l = readMonth(month(events), null, today).listings.find((e) => e.key === id)!;
  return newMemory({ ...l, availability }, id, "2027-01-04");
};

test("sold-out talks and finished months aren't opened again", async () => {
  const { opened, get } = site();
  const read = await readLecturesOnTap({ memory: [remembered("2000000001", "Sold Out"), remembered("2000000002", "Available")], today }, get, async () => {});
  assert.deepEqual(opened, [SITE, january, february, link("2000000002"), link("2000000003")]);
  // The sold-out talk is still listed, and saying nothing about it changes nothing.
  assert.deepEqual(read.listings.map((l) => l.availability), [null, "Available", "Available"]);
});

test("a month that has run out is fine, but a page with no months isn't", async () => {
  const { get } = site({ [january]: month([]), [february]: month([]) });
  assert.deepEqual((await readLecturesOnTap({ memory: [], today }, get, async () => {})).listings, []);
  await assert.rejects(readLecturesOnTap({ memory: [], today }, site({ [SITE]: "<html>" }).get, async () => {}), /links to no months/);
});

test("rows already in Notion are matched by Eventbrite's number", () => {
  assert.equal(lecturesOnTap.rowKey({ link: `${link("2000000001")}?aff=x` } as never), "2000000001");
});
