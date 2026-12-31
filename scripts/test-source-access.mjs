// Checks whether the event sources can be read from this machine. It only reads public
// pages and prints counts. It saves nothing and needs no keys.
const UA = "Mozilla/5.0 (compatible; event-reader/1.0)";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url) {
  await pause(3000);
  const response = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000) });
  return { status: response.status, body: await response.text() };
}

const unique = (list) => [...new Set(list)];
const looksBlocked = (body) => (/captcha|just a moment|access denied|verify you are human/i.test(body.slice(0, 5000)) ? ", looks blocked" : "");

async function lecturesOnTap() {
  const home = await get("https://lecturesontap.com/nyc");
  const collections = unique([...home.body.matchAll(/https:\/\/www\.eventbrite\.com\/cc\/[\w-]+/g)].map((m) => m[0]));
  console.log(`Lectures on Tap page: HTTP ${home.status}, ${collections.length} month links${looksBlocked(home.body)}`);
  let talks = [];
  for (const link of collections) {
    const { status, body } = await get(link);
    const found = unique([...body.matchAll(/https:\/\/www\.eventbrite\.com\/e\/[\w-]+-tickets-\d{10,}/g)].map((m) => m[0]));
    const total = body.match(/"upcoming":\{"pagination":\{"object_count":(\d+)/)?.[1];
    console.log(`Eventbrite month ${link.match(/nyc-(.+)-\d+$/)?.[1]}: HTTP ${status}, ${found.length} talks listed, ${total ?? "unknown"} in total${looksBlocked(body)}`);
    if (found.length) talks = found;
  }
  for (const link of talks.slice(0, 3)) {
    const { status, body } = await get(link);
    const sales = body.match(/salesStatus["\\]*:["\\]*(\w+)/)?.[1];
    console.log(`Eventbrite talk: HTTP ${status}, ${sales ?? "no sales status"}, start time ${/"startDate"/.test(body) ? "found" : "missing"}${looksBlocked(body)}`);
  }
}

async function theMoth() {
  const list = await get("https://www.themoth.org/tickets/upcoming-events?location=new-york-ny");
  const shows = unique([...list.body.matchAll(/https:\/\/www\.themoth\.org\/tickets\/(?!upcoming-events)[\w-]+/g)].map((m) => m[0]));
  const onSaleLater = [...list.body.matchAll(/On sale \w{3} /g)].length;
  console.log(`The Moth listing: HTTP ${list.status}, ${shows.length} shows, ${onSaleLater} on sale later${looksBlocked(list.body)}`);
  for (const link of shows.slice(0, 2)) {
    const { status, body } = await get(link);
    console.log(`The Moth show: HTTP ${status}, start time ${/stories begin/i.test(body) ? "found" : "missing"}${looksBlocked(body)}`);
  }
}

async function recessGrove() {
  const page = await get("https://www.recessgrove.com/events");
  const feed = page.body.match(/https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/)?.[0];
  console.log(`Recess Grove page: HTTP ${page.status}, feed address ${feed ? "found" : "missing"}${looksBlocked(page.body)}`);
  if (!feed) return;
  const { status, body } = await get(feed);
  const text = body.trim();
  let rows = [];
  try {
    rows = text.startsWith("[") ? JSON.parse(text) : text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  } catch {}
  const month = (m) => rows.filter((r) => r.d?.startsWith(m)).length;
  console.log(`Recess Grove feed: HTTP ${status}, ${rows.length} sessions, January ${month("2027-01")}, February ${month("2027-02")}, no seats left ${rows.filter((r) => String(r.sa) === "0").length}`);
}

await Promise.all([["Lectures on Tap", lecturesOnTap], ["The Moth", theMoth], ["Recess Grove", recessGrove]].map(async ([name, check]) => {
  try {
    await check();
  } catch (error) {
    console.log(`${name}: couldn't be read (${error.message}${error.cause ? `, ${error.cause.code ?? error.cause.message}` : ""})`);
  }
}));
