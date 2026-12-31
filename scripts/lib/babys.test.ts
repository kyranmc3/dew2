import assert from "node:assert/strict";
import { test } from "node:test";
import { CALENDAR, fullPoster, isWaitingRoom, pagesToOpen, readBabys, readCalendar, readShow } from "./babys.ts";
import { newMemory, type Memory } from "./import-plan.ts";
import { plainText } from "./web-pages.ts";

const image = (edits: object) => `https://img.example.com/${Buffer.from(JSON.stringify({ bucket: "b", key: "k", edits })).toString("base64")}`;
const card = (id: number, name: string, date: string) =>
  `<div id="li${id}" class="search-event"><a href="/event/some-show/${id}?afflky=BabysAllRightBrooklyn" aria-label="Buy tickets for ${name} on ${date}">GET TICKETS</a><img src="${image({ resize: { width: 365 } })}" /><div class="event-name">${name}</div></div>`;
const show = (body: string, title = "Kiwi Jr.") => `<div class="event-hero__title">${title}</div>
  <div class="event-hero__subtitle">Lightheaded, Guyscrapers</div>
  <div class="event-hero__doortime"><span><span class="doortime-label"> Doors: </span>6:30PM | </span><span><span class="showtime-label"> Show: </span>7:00PM</span></div>${body}<p>21+</p>`;
const tickets = '<span id="subtotal_1">$26.50</span><span id="subtotal_2">$21.22</span>';

test("readCalendar reads each show, with the year", () => {
  const { listings, broken } = readCalendar(card(701691, "Them &amp; I", "January 19 2027") + card(5, "No Date", "soon"));
  assert.equal(broken, 1);
  assert.equal(listings.length, 1);
  assert.deepEqual([listings[0].key, listings[0].name, listings[0].date], ["701691", "Them & I", "2027-01-19"]);
  assert.equal(listings[0].poster, image({}));
});

test("postponed and cancelled shows keep their name", () => {
  for (const [title, name, status] of [
    ["POSTPONED: Cut Worms", "Cut Worms", "postponed"],
    ["Cut Worms (Cancelled)", "Cut Worms", "cancelled"],
    ["Cut Worms - POSTPONED", "Cut Worms", "postponed"],
    ["Cut Worms", "Cut Worms", null],
  ]) {
    const [l] = readCalendar(card(1, title!, "February 12 2027")).listings;
    assert.deepEqual([l.name, l.status], [name, status]);
  }
});

test("readShow finds times, lineup, lowest price and availability", () => {
  assert.deepEqual(readShow(show(tickets)), { start: "7:00 PM", featuring: "Kiwi Jr., Lightheaded, Guyscrapers", price: 21.22, availability: "Available", notes: ["Doors 6:30 PM.", "21+."], status: null });
  const waitlist = readShow(show("<a>JOIN WAITLIST</a>"));
  assert.deepEqual([waitlist.price, waitlist.availability], [null, "Waitlist"]);
  assert.equal(readShow(show("Coming soon")).availability, null);
  assert.equal(readShow(show('<span id="subtotal_1">$0.00</span>')).price, 0);
});

test("text and posters are cleaned up", () => {
  assert.equal(plainText("Baby&#39;s <b>All&nbsp;Right</b> &#x2B; &amp;"), "Baby's All Right + &");
  assert.equal(fullPoster("https://img.example.com/plain.jpg"), "https://img.example.com/plain.jpg");
  assert.equal(fullPoster("nope"), null);
});

const remember = (id: number, checked: string | null): Memory => newMemory({ ...readCalendar(card(id, "A", "January 20 2027")).listings[0] }, `page-${id}`, checked);
test("new shows are opened first, then the ones checked longest ago", () => {
  const listings = readCalendar([1, 2, 3, 4, 5, 6].map((n) => card(n, `Show ${n}`, `January ${10 + n} 2027`)).join("") + card(9, "Far off", "April 1 2027")).listings;
  const memory = [remember(1, "2027-01-04"), remember(2, "2027-01-01"), remember(3, "2026-12-30"), remember(4, "2027-01-02"), remember(5, "2027-01-05"), remember(6, null)];
  // 1 and 5 were checked in the last three days.
  assert.deepEqual(pagesToOpen(listings, memory, "2027-01-05", "2027-03-07").map((l) => l.key), ["6", "9", "3", "2", "4"]);
});

test("a run opens at most 25 pages", () => {
  const listings = readCalendar(Array.from({ length: 40 }, (_, i) => card(i + 1, "A", "January 20 2027")).join("")).listings;
  assert.equal(pagesToOpen(listings, [], "2027-01-05", "2027-03-07").length, 25);
});

const wait = async () => {};
const waitingRoom = "<h1>You&#39;re in line!</h1>";
const site = (pages: Record<string, string | number>) => {
  const opened: string[] = [];
  const get = async (url: string) => {
    opened.push(url);
    const page = Object.entries(pages).find(([part]) => url.includes(part))?.[1] ?? 404;
    return typeof page === "number" ? { status: page, body: "" } : { status: 200, body: page };
  };
  return { get, opened };
};
const input = { memory: [], today: "2027-01-05", windowEnd: "2027-03-07", openPages: true };
const more = '<a href="/wafform.aspx?_lfv=12&amp;AJAX=1">2</a>';
const first = card(1, "One", "January 10 2027") + more;
const second = card(2, "Two", "January 11 2027") + card(3, "Three", "January 12 2027") + more;

test("every calendar page is read, and show details are added", async () => {
  const { get } = site({ "/event/": show(tickets), wafform: second });
  const read = await readBabys(input, async (url) => (url === CALENDAR ? { status: 200, body: first } : get(url)), wait);
  assert.deepEqual(read.listings.map((l) => [l.key, l.price]), [["1", 21.22], ["2", 21.22], ["3", 21.22]]);
  assert.equal(read.checkedOn.size, 3);
  assert.equal(read.blockedBy, null);
});

test("a waiting room stops the show pages, but new shows are still listed", async () => {
  assert.ok(isWaitingRoom(waitingRoom));
  const { get, opened } = site({ wafform: second, "/event/some-show/1": show(tickets), "/event/": waitingRoom });
  const read = await readBabys(input, async (url) => (url === CALENDAR ? { status: 200, body: first } : get(url)), wait);
  assert.equal(read.blockedBy, "waiting room");
  assert.deepEqual(read.listings.map((l) => l.availability), ["Available", null, null]);
  assert.deepEqual([...read.checkedOn.keys()], ["1"]);
  assert.equal(opened.filter((url) => url.includes("/event/")).length, 2);
});

test("show pages aren't opened when they were blocked earlier that day", async () => {
  const { get, opened } = site({ wafform: second });
  await readBabys({ ...input, openPages: false }, async (url) => (url === CALENDAR ? { status: 200, body: first } : get(url)), wait);
  assert.equal(opened.some((url) => url.includes("/event/")), false);
});

test("a calendar page that's missing, empty or a waiting room stops the run", async () => {
  for (const page of [500, "<html></html>", waitingRoom]) {
    const { get } = site({ wafform: page });
    await assert.rejects(readBabys(input, async (url) => (url === CALENDAR ? { status: 200, body: first } : get(url)), wait), /calendar page 2/);
  }
});
