// Reads Baby's All Right's calendar and show pages, which Eventim hosts.

import { httpUrl, type Listing, type Memory, type SourceInfo } from "./import-plan.ts";
import { parseTime } from "./notion-events.ts";

const HOST = "https://wl.eventim.us";
export const CALENDAR = `${HOST}/BabysAllRightBrooklyn`;

const showId = (link: string | null) => link?.match(/\/event\/[^/?]+\/(\d+)/)?.[1] ?? null;

export const babys: SourceInfo = {
  name: "Baby's All Right",
  fallbackLink: CALENDAR,
  stableKeys: true, // the number in the link stays the same when the rest changes
  rowKey: (row) => showId(row.link),
};

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", eacute: "é" };
export function plainText(html: string | undefined): string | null {
  const text = (html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) =>
      decimal || hex ? String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)) : (ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? all),
    )
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function isoDate(value: string | undefined): string | null {
  const [, month, day, year] = value?.match(/([a-z]+) (\d{1,2}),? (\d{4})$/i) ?? [];
  const index = MONTHS.indexOf(month?.toLowerCase());
  return index < 0 ? null : `${year}-${String(index + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

// Calendar images are cropped to small squares. The address is encoded text that includes
// the crop, so taking it out gives the full poster.
export function fullPoster(value: string | null | undefined): string | null {
  const url = httpUrl(value);
  if (!url) return null;
  try {
    const image = JSON.parse(Buffer.from(url.pathname.slice(1), "base64").toString());
    if (!image.key) return url.href;
    return `${url.origin}/${Buffer.from(JSON.stringify({ ...image, edits: {} })).toString("base64")}`;
  } catch {
    return url.href;
  }
}

const typeFor = (name: string) => (/baby dance|valley latini|\bNYE\b|^dj\b/i.test(name) ? "Dance Night" : /^HR with\b|jazzfest/i.test(name) ? "Other" : "Concert");
const statusFor = (text: string): Listing["status"] => (/\bpostponed\b/i.test(text) ? "postponed" : /\bcancell?ed\b/i.test(text) ? "cancelled" : null);

export function readCalendar(html: string): { listings: Listing[]; broken: number } {
  const cards = html.split('class="search-event"').slice(1);
  const listings = cards.flatMap((card): Listing[] => {
    const path = card.match(/href="(\/event\/[^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
    const link = path ? HOST + path : null;
    const key = showId(link);
    const title = plainText(card.match(/class="event-name">([\s\S]*?)<\/div>/)?.[1]);
    const date = isoDate(card.match(/aria-label="Buy tickets for [^"]* on ([^"]+)"/)?.[1]?.trim());
    if (!key || !title || !date) return [];
    // Names stay the same when a show is postponed, and the change is flagged instead.
    const name = title.replace(/^[\s*[(]*(?:postponed|cancell?ed)[\s*\])]*[:–-]?\s*|\s*[-–:([*]+\s*(?:postponed|cancell?ed)[\s\])*]*$/gi, "").trim() || title;
    return [
      {
        key,
        name,
        date,
        start: null,
        end: null,
        venue: "Baby's All Right",
        neighborhood: "Williamsburg",
        type: typeFor(name),
        featuring: null,
        price: null,
        availability: null,
        link,
        description: null,
        poster: fullPoster(card.match(/<img src="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&")),
        notes: [],
        status: statusFor(title),
      },
    ];
  });
  return { listings, broken: cards.length - listings.length };
}

export type ShowPage = Pick<Listing, "start" | "featuring" | "price" | "availability" | "notes" | "status">;

export function readShow(html: string): ShowPage {
  const part = (name: string) => plainText(html.match(new RegExp(`class="event-hero__${name}">([\\s\\S]*?)</div>`))?.[1]);
  const title = part("title");
  const support = part("subtitle");
  const times = part("doortime") ?? "";
  const time = (label: string) => {
    const value = times.match(new RegExp(`${label}:\\s*(\\d{1,2}(?::\\d{2})?)\\s*([AP]M)`, "i"));
    const text = value ? `${value[1]} ${value[2].toUpperCase()}` : null;
    return text && parseTime(text) ? text : null;
  };
  const prices = [...html.matchAll(/id="subtotal_\d+">\s*(?:\$\s*([\d,]+(?:\.\d{2})?)|(free))/gi)].map((m) => (m[2] ? 0 : Number(m[1].replaceAll(",", ""))));
  const doors = time("Doors");
  const age = html.match(/\b(1[68]|21)\+/)?.[1];
  return {
    start: time("Show"),
    featuring: title && [title, support].filter(Boolean).join(", "),
    price: prices.length ? Math.min(...prices) : null,
    availability: prices.length ? "Available" : /join waitlist/i.test(html) ? "Waitlist" : null,
    notes: [doors && `Doors ${doors}.`, age && `${age}+.`].filter((note): note is string => !!note),
    status: statusFor(title ?? ""),
  };
}

export const isWaitingRoom = (html: string) => /you(?:'|’|&#0?39;|&rsquo;)re in line/i.test(html);

const RECHECK_DAYS = 3;
// The site showed a block after about 38 pages in a row, so this stays well under that. Shows
// left over are still added from the calendar, and get their details over the next days.
const PAGES_PER_RUN = 25;
const daysBefore = (date: string, days: number) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);

// New shows first, then a third of the ones in dew's window, starting with those checked
// longest ago. That gets round to each show about every three days.
export function pagesToOpen(listings: Listing[], memory: Memory[], today: string, windowEnd: string): Listing[] {
  const checkedOn = new Map(memory.map((m) => [m.source_key, m.page_checked_on]));
  const byDate = [...listings].sort((a, b) => a.date.localeCompare(b.date));
  const unopened = byDate.filter((l) => !checkedOn.get(l.key));
  const inWindow = byDate.filter((l) => l.date <= windowEnd);
  const due = inWindow
    .filter((l) => checkedOn.get(l.key) && checkedOn.get(l.key)! <= daysBefore(today, RECHECK_DAYS))
    .sort((a, b) => checkedOn.get(a.key)!.localeCompare(checkedOn.get(b.key)!));
  return [...unopened, ...due.slice(0, Math.ceil(inWindow.length / RECHECK_DAYS))].slice(0, PAGES_PER_RUN);
}

type Get = (url: string, referer?: string) => Promise<{ status: number; body: string }>;

// The later calendar pages only load with the cookies from the first one.
function browser(): Get {
  const cookies = new Map<string, string>();
  return async (url, referer) => {
    const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0 (compatible; event-reader/1.0)" };
    if (cookies.size) headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (referer) headers.Referer = referer;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0];
      cookies.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    }
    return { status: response.status, body: await response.text() };
  };
}

export type BabysRead = { listings: Listing[]; checkedOn: Map<string, string>; blockedBy: string | null; opened: number };

export async function readBabys(
  { memory, today, windowEnd, openPages }: { memory: Memory[]; today: string; windowEnd: string; openPages: boolean },
  get: Get = browser(),
  pause: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<BabysRead> {
  const listings = new Map<string, Listing>();
  let broken = 0;
  const queue = [CALENDAR];
  const queued = new Set(queue);
  for (let i = 0; i < queue.length; i += 1) {
    if (i >= 20) throw new Error("Baby's calendar has more than 20 pages, which looks wrong.");
    if (i) await pause(2000);
    const page = await get(queue[i], i ? CALENDAR : undefined);
    if (isWaitingRoom(page.body)) throw new Error(`Baby's calendar page ${i + 1} showed a waiting room.`);
    if (page.status !== 200) throw new Error(`Baby's calendar page ${i + 1} returned ${page.status}.`);
    const read = readCalendar(page.body);
    // A missing page would make its shows look dropped, so it stops the run.
    if (read.listings.length === 0) throw new Error(`Baby's calendar page ${i + 1} listed no shows. The site may have changed.`);
    broken += read.broken;
    for (const l of read.listings) listings.set(l.key, l);
    for (const [, path] of page.body.matchAll(/href="(\/wafform[^"]+)"/g)) {
      const url = HOST + path.replaceAll("&amp;", "&");
      if (!queued.has(url)) {
        queued.add(url);
        queue.push(url);
      }
    }
  }
  if (broken > listings.size / 20) throw new Error(`${broken} of Baby's shows have no name, date or link. The site may have changed.`);

  const checkedOn = new Map<string, string>();
  let blockedBy: string | null = null;
  let opened = 0;
  let failures = 0;
  const all = [...listings.values()].filter((l) => l.date >= today);
  for (const l of openPages ? pagesToOpen(all, memory, today, windowEnd) : []) {
    await pause(3000);
    const page = await get(l.link!).catch(() => null);
    opened += 1;
    // Being asked to wait or refused means stop for the day, not try harder.
    if (page && (isWaitingRoom(page.body) || page.status === 403 || page.status === 429)) {
      blockedBy = isWaitingRoom(page.body) ? "waiting room" : `status ${page.status}`;
      break;
    }
    if (page?.status !== 200 || !page.body.includes("event-hero__title")) {
      failures += 1;
      if (failures >= 3) {
        blockedBy = `unreadable pages, last status ${page?.status ?? "none"}`;
        break;
      }
      continue;
    }
    const show = readShow(page.body);
    Object.assign(l, show, { status: l.status ?? show.status });
    checkedOn.set(l.key, today);
  }
  return { listings: all.sort((a, b) => a.date.localeCompare(b.date)), checkedOn, blockedBy, opened };
}
