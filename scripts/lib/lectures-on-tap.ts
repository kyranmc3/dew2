// Reads Lectures on Tap's New York talks from the Eventbrite pages their site links to.

import { httpUrl, type Listing, type Memory, type SourceInfo } from "./import-plan.ts";
import type { Gap } from "./run-schedule.ts";
import { clockTime, getPageText, openEach, readOrStop, textLines, wait, type Get, type Opened, type Pause } from "./web-pages.ts";

export const SITE = "https://lecturesontap.com/nyc";

const talkId = (link: string | null) => link?.match(/tickets-(\d{10,})/)?.[1] ?? null;

export const lecturesOnTap: SourceInfo = {
  name: "Lectures on Tap",
  fallbackLink: SITE,
  trustAvailability: true,
  stableKeys: true, // Eventbrite's number for the talk
  rowKey: (row) => talkId(row.link),
};

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// Each month has its own page, such as /cc/lectures-on-tap-nyc-january-2027-4895025.
export function monthPages(html: string): { url: string; month: string | null }[] {
  const urls = new Set([...html.matchAll(/https:\/\/www\.eventbrite\.com\/cc\/[\w-]+/g)].map((m) => m[0]));
  return [...urls].map((url) => {
    const [, name, year] = url.match(/-([a-z]+)-(\d{4})-\d+$/) ?? [];
    const index = MONTHS.indexOf(name);
    return { url, month: index < 0 ? null : `${year}-${String(index + 1).padStart(2, "0")}` };
  });
}

// `Lectures on Tap - "Negotiation Psychology 101"` becomes `Negotiation Psychology 101`.
export function talkName(title: string): string {
  const name = title.replace(/^\s*lectures on tap\s*[-–—:]\s*/i, "").replace(/\s+/g, " ").trim();
  return name.match(/^["“”](.*)["“”]$/)?.[1].trim() || name;
}

type Talk = { id: string; name: { text: string }; url: string; start: { local: string }; end?: { local: string } | null; logo?: { original?: { url?: string } } | null };
type Month = { pagination: { has_more_items: boolean }; events: Talk[] };

function pageData(html: string): unknown {
  try {
    return JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? "null");
  } catch {
    return null;
  }
}

function find(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  if (!Array.isArray(value) && key in value) return (value as Record<string, unknown>)[key];
  for (const inner of Object.values(value)) {
    const found = find(inner, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function readMonth(html: string, month: string | null, today: string): { listings: Listing[]; gaps: Gap[] } {
  const upcoming = (find(pageData(html), "events_in_collection") as { upcoming?: Month } | undefined)?.upcoming;
  if (!Array.isArray(upcoming?.events) || !upcoming.pagination) throw new Error("A Lectures on Tap month page has no list of talks. The site may have changed.");
  const listings = upcoming.events.flatMap((talk): Listing[] => {
    const date = talk.start?.local?.slice(0, 10);
    if (!talk.id || !talk.name?.text || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !httpUrl(talk.url)) return [];
    return [
      {
        key: talk.id,
        name: talkName(talk.name.text),
        date,
        start: clockTime(talk.start.local.slice(11)),
        end: clockTime(talk.end?.local?.slice(11)),
        venue: null, // emailed after purchase
        neighborhood: null,
        type: "Lecture",
        format: null,
        featuring: null,
        price: null,
        availability: null,
        link: talk.url,
        description: null,
        poster: httpUrl(talk.logo?.original?.url)?.href ?? null,
        notes: ["The exact bar is emailed after purchase."],
        status: null,
      },
    ];
  });
  const broken = upcoming.events.length - listings.length;
  if (broken > upcoming.events.length / 10) throw new Error(`${broken} of ${upcoming.events.length} talks have no name, date or link. The site may have changed.`);
  // It only lists the next 24. Others on the last day listed could be cut off too.
  const lastListed = listings.map((l) => l.date).sort().at(-1) ?? today;
  const gaps = upcoming.pagination.has_more_items ? [{ from: lastListed, to: month ? `${month}-31` : "9999-12-31" }] : [];
  return { listings: listings.filter((l) => l.date >= today), gaps };
}

const AVAILABILITY: [RegExp, string][] = [
  [/^sold_out$/, "Sold Out"],
  [/^on_sale$/, "Available"],
  [/not_yet|upcoming|before/, "Not On Sale"],
];

export function readTalk(html: string): Partial<Listing> | null {
  const sales = html.match(/"salesStatus":\{"salesStatus":"(\w+)"/)?.[1];
  const events = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap(([, json]) => {
    try {
      const event = JSON.parse(json);
      return event.startDate ? [event] : [];
    } catch {
      return [];
    }
  });
  if (!sales || events.length === 0) return null;
  const [event] = events;
  const price = Number([event.offers].flat()[0]?.lowPrice ?? NaN);
  const lines = textLines(html);
  const at = lines.findIndex((line) => /speaker:/i.test(line));
  const speaker = at < 0 ? null : lines[at].replace(/^.*?speaker:\s*/i, "") || lines[at + 1];
  return {
    neighborhood: event.location?.name?.trim() || null,
    featuring: speaker?.replace(/^professor\s+/i, "").trim() || null,
    price: Number.isNaN(price) ? null : price,
    availability: AVAILABILITY.find(([pattern]) => pattern.test(sales))?.[1] ?? null,
    status: /EventCancelled/.test(event.eventStatus) ? "cancelled" : /EventPostponed/.test(event.eventStatus) ? "postponed" : null,
  };
}

export type LecturesRead = Opened & { listings: Listing[]; gaps: Gap[] };

export async function readLecturesOnTap({ memory, today }: { memory: Memory[]; today: string }, get: Get = getPageText, pause: Pause = wait): Promise<LecturesRead> {
  const pages = monthPages(await readOrStop(get, SITE, "Lectures on Tap's page"));
  if (pages.length === 0) throw new Error("Lectures on Tap's page links to no months. The site may have changed.");
  const listings = new Map<string, Listing>();
  const gaps: Gap[] = [];
  for (const { url, month } of pages.filter((p) => !p.month || p.month >= today.slice(0, 7))) {
    await pause(3000);
    const read = readMonth(await readOrStop(get, url, "A Lectures on Tap month page"), month, today);
    for (const l of read.listings) listings.set(l.key, l);
    gaps.push(...read.gaps);
  }
  const all = [...listings.values()].sort((a, b) => a.date.localeCompare(b.date));
  // Sold-out talks aren't opened again.
  const known = new Map(memory.map((m) => [m.source_key, m]));
  const toOpen = all.filter((l) => !known.get(l.key)?.page_checked_on || known.get(l.key)!.last_seen.availability !== "Sold Out");
  return { listings: all, gaps, ...(await openEach(toOpen, readTalk, { today, get, pause })) };
}
