// Turns the feed behind Recess Grove's calendar into listings.

import { cleanLink, httpUrl, simplify, type Listing, type SourceInfo } from "./import-plan.ts";
import { clockTime, getPageText, readOrStop, wait, type Get, type Pause } from "./web-pages.ts";

export const CALENDAR = "https://www.recessgrove.com/events";

// Sessions often share a link, and some classes run twice a day.
const keyFor = (date: string, time: string | null, name: string) => `${date} ${time ?? "?"} ${simplify(name)}`;

export const recessGrove: SourceInfo = {
  name: "Recess Grove",
  fallbackLink: CALENDAR,
  fallbackPoster: "https://images.squarespace-cdn.com/content/v1/64e622b5f97fa42204c753ed/1692803772148-QRPU4NRMYCIEL4HRF4WJ/RecessGrove_LOGO_full_V.png",
  trustAvailability: true,
  stableKeys: false,
  rowKey: (row) => keyFor(row.event_date, row.start_time, row.name),
};

export type Session = {
  d: string; // date
  t?: string | null; // start time, as 18:00
  n: string; // name
  w?: string | null; // who's teaching
  p?: number | string | null; // price
  m?: string | null; // medium
  url?: string | null;
  img?: string | null;
  b?: boolean | string | null; // whether it can be booked yet
  sa?: number | string | null; // seats left, or null if the feed doesn't know
  fr?: boolean | string | null; // free
  part?: string | null; // 1/4 for the first of four
  cad?: string | null; // weekly, for a course that meets every week
  generated_at?: string | null;
};

// The site warns that true and false can arrive as text.
const isTrue = (value: unknown) => value === true || value === "true";
const number = (value: unknown) => (value === null || value === undefined || value === "" || Number.isNaN(Number(value)) ? null : Number(value));

export function availabilityFor(s: Session): string {
  const seats = number(s.sa);
  if (seats !== null && seats <= 0) return "Sold Out";
  if (!isTrue(s.b)) return "Not On Sale";
  return seats !== null && seats <= 3 ? "Few Left" : "Available";
}

function typeFor(s: Session, name: string): string {
  if (/studio social|mural & mingle|ink & drink|knit, hook|reading rhythms/i.test(name) || s.m === "Social") return "Social";
  if (/sofar sounds|concert/i.test(name)) return "Concert";
  return s.m === "Music" || /thoughts on things/i.test(name) ? "Other" : "Class";
}

export function toListing(s: Session): Listing {
  const name = s.n
    .replace(/\s*\[regular format\]/i, "")
    .replace(/\s*\(?\b\d\/\d\)?\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const [, part, parts] = (s.part ?? "").match(/^(\d+)\/(\d+)$/) ?? [];
  const isWeekly = s.cad === "weekly";
  return {
    key: keyFor(s.d, s.t ?? null, name),
    name,
    date: s.d,
    start: clockTime(s.t),
    end: null,
    venue: "Recess Grove",
    neighborhood: "Williamsburg",
    type: typeFor(s, name),
    format: isWeekly || part || /\bseries\b/i.test(s.n) ? "Course" : "Drop-In",
    featuring: s.w?.trim() || null,
    price: isTrue(s.fr) ? 0 : number(s.p),
    availability: availabilityFor(s),
    link: cleanLink(s.url),
    description: null,
    poster: httpUrl(s.img?.split("#")[0])?.href ?? null, // the part after # is how the site crops it
    notes: [isWeekly && "Meets every week.", part && `Part ${part} of ${parts}.`, !s.url && "No booking link yet, so this links to Recess Grove's calendar."].filter((note): note is string => !!note),
    status: null,
  };
}

const STALE_DAYS = 7;
export function readFeed(text: string, today: string): Listing[] {
  let feed: Partial<Session>[];
  try {
    const body = text.trim();
    feed = body.startsWith("[") ? JSON.parse(body) : body.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    throw new Error("Recess Grove's feed couldn't be read. The site may have changed.");
  }
  const isBroken = (s: Partial<Session> | null) => typeof s?.n !== "string" || !s.n.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(s.d ?? "") || (!!s.t && !clockTime(s.t));
  const broken = feed.filter(isBroken);
  if (feed.length === 0 || broken.length > feed.length / 20) throw new Error(`${broken.length} of ${feed.length} Recess Grove sessions have no name, date or time. The site may have changed.`);
  const madeOn = feed[0].generated_at?.slice(0, 10);
  if (madeOn && Date.parse(today) - Date.parse(madeOn) > STALE_DAYS * 86400000) throw new Error(`Recess Grove's feed hasn't been updated since ${madeOn}.`);
  const seen = new Set<string>();
  return (feed as Session[])
    .filter((s) => !isBroken(s) && s.d >= today)
    .map(toListing)
    .filter((l) => !seen.has(l.key) && seen.add(l.key))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// The feed's address is read from the page, because it changes when they republish it.
export async function readRecessGrove(today: string, get: Get = getPageText, pause: Pause = wait): Promise<Listing[]> {
  const page = await readOrStop(get, CALENDAR, "Recess Grove's calendar");
  const feed = page.match(/https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/)?.[0];
  if (!feed) throw new Error("Recess Grove's calendar has no feed any more. The site may have changed.");
  await pause(3000);
  return readFeed(await readOrStop(get, feed, "Recess Grove's feed"), today);
}
