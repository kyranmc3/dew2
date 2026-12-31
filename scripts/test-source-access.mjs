// Checks whether the event sources can be read from this machine. It only reads public
// pages and prints counts. It saves nothing and needs no keys.
const UA = "Mozilla/5.0 (compatible; event-reader/1.0)";
const BABYS = "https://wl.eventim.us/BabysAllRightBrooklyn";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cookies = new Map();

async function get(url, headers = {}) {
  const jar = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  const response = await fetch(url, { headers: { "User-Agent": UA, ...(url.startsWith("https://wl.eventim.us") && jar ? { Cookie: jar } : {}), ...headers }, signal: AbortSignal.timeout(30000) });
  if (url.startsWith("https://wl.eventim.us")) {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
  return { status: response.status, body: await response.text() };
}

const waitingRoom = (body) => /you(?:'|’|&#0?39;|&rsquo;)re in line/i.test(body);

async function blackLinkup() {
  const { status, body } = await get("https://theblacklinkup-events.co/api/events");
  let events = [];
  try {
    events = JSON.parse(body);
  } catch {}
  const list = Array.isArray(events) ? events : [];
  const nyc = (month) => list.filter((e) => e.city === "NYC" && e.date?.startsWith(month)).length;
  console.log(`Black Link Up: HTTP ${status}, ${list.length} events, NYC January ${nyc("2027-01")}, NYC February ${nyc("2027-02")}`);
}

async function babys() {
  const ids = new Map();
  const read = (body) => {
    const before = ids.size;
    for (const [, slug, id] of body.matchAll(/\/event\/([^"?\s<>]+)\/(\d{5,7})/g)) ids.set(id, slug);
    return ids.size - before;
  };
  const first = await get(BABYS);
  console.log(`Baby's calendar page 1: HTTP ${first.status}, ${read(first.body)} shows${waitingRoom(first.body) ? ", waiting room" : ""}`);
  const links = [...new Set([...first.body.matchAll(/href="(\/wafform[^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&")))];
  for (const [i, link] of links.entries()) {
    await pause(2000);
    const page = await get(`https://wl.eventim.us${link}`, { Referer: BABYS });
    console.log(`Baby's calendar page ${i + 2}: HTTP ${page.status}, ${read(page.body)} more shows${waitingRoom(page.body) ? ", waiting room" : ""}`);
    if (waitingRoom(page.body)) break;
  }
  console.log(`Baby's calendar total: ${ids.size} shows`);

  // A few show pages, one at a time. Stop at the first waiting room, and don't retry it.
  for (const [id, slug] of [...ids].slice(0, 6)) {
    await pause(4000);
    const { status, body } = await get(`https://wl.eventim.us/event/${slug}/${id}?afflky=BabysAllRightBrooklyn`);
    const kind = waitingRoom(body) ? "waiting room" : /join waitlist/i.test(body) ? "waitlist" : /Price per Ticket/i.test(body) ? "tickets" : "other";
    console.log(`Baby's show ${id}: HTTP ${status}, ${kind}`);
    if (kind === "waiting room") break;
  }
}

for (const [name, check] of [["Black Link Up", blackLinkup], ["Baby's All Right", babys]]) {
  try {
    await check();
  } catch (error) {
    console.log(`${name}: couldn't be read (${error.message}${error.cause ? `, ${error.cause.code ?? error.cause.message}` : ""})`);
  }
}
