// Turns The Black Linkup's event feed into listings.

import { cleanLink, httpUrl, nameKey, simplify, type Listing, type SourceInfo } from "./import-plan.ts";
import { parseTime } from "./notion-events.ts";

export const SITE = "https://theblacklinkup-events.co/";

export const blackLinkup: SourceInfo = {
  name: "Black Link Up",
  fallbackLink: SITE,
  stableKeys: false, // the feed's ids are spreadsheet row numbers that shift
  rowKey: (row) => nameKey({ name: row.name, date: row.event_date }),
};

export type FeedEvent = {
  title: string;
  date: string;
  city: string;
  time?: string | null;
  location?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  ticketUrl?: string | null;
  noAdvancedTicketSales?: boolean;
};

// The feed's coordinates are often a placeholder in the middle of the borough, so
// neighborhoods come from this list, checked against each venue's street address.
const VENUES: Record<string, string[]> = {
  "Bed-Stuy": ["1080 Bar & Lounge", "1406 Fulton St", "Acoustik Garden Lounge", "BrownstoneJAZZ", "Dick & Jane's", "Dick & Jane's Bar Room", "Poise", "Secret Pour", "The Grotto"],
  "Brooklyn Heights": ["Books Are Magic Montague", "St. Ann & the Holy Trinity Church"],
  Bushwick: ["Cafe Erzulie", "Damballa", "Lovejoy's", "The Bush", "The House on Locust", "The Ivory On Park", "The Sultan Room", "Xanadu"],
  "Clinton Hill": ["Brooklyn Music Kitchen", "By Any Other Name"],
  "Crown Heights": ["Bedford Central Presbyterian Church", "Crown Hill Theatre", "Friends and Lovers", "Pacific BK", "Revel Loft"],
  "Downtown Brooklyn": ["Ace Hotel (The Lobby)"],
  "East Harlem": ["The Africa Center"],
  "East New York": ["Dave & Buster's", "Red Crab Juicy Seafood"],
  "East Williamsburg": ["Aura Cocina", "Elsewhere", "Hello Meadow BK", "Polygon Brooklyn", "The Meadows"],
  Flatbush: ["204 Parkside", "Fit4Dance", "Lips Cafe"],
  "Flatiron District": ["134 W 29th St", "Barnes & Noble Union Square", "Out of Ordinary", "Time Out Market Union Square"],
  "Fort Greene": ["Haiti Cultural Exchange"],
  Gowanus: ["ONE77", "Public Records", "Textile Arts Center", "Wild East Brewing Co."],
  "Greenwich Village": ["Strand Bookstore"],
  Harlem: ["Harlem Nights", "Native Harlem", "Row House", "Schomburg Center", "Silvana", "Studio Museum in Harlem", "The Corner Lounge Bistro"],
  "Long Island City": ["Record Room"],
  "Lower East Side": ["Mr. Purple"],
  "Midtown Manhattan": ["265 W 37th St", "5th & Mad", "Musica NYC"],
  "Prospect Heights": ["BierWax", "The Se7en"],
  Ridgewood: ["Nowadays"],
  SoHo: ["SOB's"],
  Tribeca: ["City Vineyard"],
  "West Village": ["Church of the Village"],
  Williamsburg: ["Jolene Sound Room", "LilliStar", "Lillistar Rooftop (Moxy Williamsburg)", "Superior Ingredients", "Unveiled", "Unveiled New York"],
};

const NEIGHBORHOODS = new Map(Object.entries(VENUES).flatMap(([area, venues]) => venues.map((v) => [simplify(v), area] as const)));

// The first match wins. These are guesses from the title, and a type set in Notion wins.
const TYPES: [string, RegExp][] = [
  ["Class", /vision board|workshop|\bclass\b/i],
  ["Storytelling", /poetry|poets|open mic|spoken word/i],
  ["Lecture", /conversation|book launch|book tour|table talk|in dialogue|\bpanel\b|unapologetically you|: habila|making a killing|hope in a classroom|rethinking justice/i],
  ["Concert", /jazz|concert|residency|retrospective|\btrc\b|living room series|tribute|excerpts|live performance|50th show/i],
  ["Social", /book (club|group)|spades|game night|\buno\b|brunch|soup|healing space|singles|salon|anime|day of service|dinner party|dear harlem/i],
  ["Other", /exhibit|art gala|\bexpo\b|studio sunday|paint that|art n bouyon|comedy|best night ever|football/i],
  ["Dance Night", /./],
];

export const typeFor = (title: string) => TYPES.find(([, pattern]) => pattern.test(title))![0];

// "10:00 PM – 4:00 AM" gives both times. Either side can be "-" or "TBA".
export function splitTime(value?: string | null): { start: string | null; end: string | null } {
  const [start, end] = (value ?? "").split(/\s+[–-]\s+/).map((part) => (parseTime(part) ? part.trim() : null));
  return { start: start ?? null, end: end ?? null };
}

// "Poise, Brooklyn (271 Malcolm X Blvd)" gives the venue and the address.
export function splitVenue(value?: string | null): { venue: string | null; address: string | null } {
  const match = (value ?? "").trim().match(/^(.*?)(?:,\s*(?:Manhattan|Brooklyn|Queens|(?:The )?Bronx|Staten Island|NYC|LIC|Harlem)(?:\s*\((.+)\))?)?$/);
  const venue = match?.[1].trim();
  return { venue: venue && !/\bTBA\b/i.test(venue) ? venue : null, address: match?.[2] ?? null };
}

export const neighborhoodFor = (venue: string | null) => (venue && NEIGHBORHOODS.get(simplify(venue))) || null;

// Most posters go through a resizing proxy, which sometimes fails, so use the original.
export function posterUrl(value?: string | null): string | null {
  const url = value ? httpUrl(value, SITE) : null;
  if (!url) return null;
  return httpUrl(url.searchParams.get("src") ?? (url.pathname === "/_next/image" ? url.searchParams.get("url") : null))?.href ?? url.href;
}

export function toListing(event: FeedEvent): Listing {
  const { start, end } = splitTime(event.time);
  const { venue, address } = splitVenue(event.location);
  const link = cleanLink(event.ticketUrl);
  // Descriptions often open with the street address, which isn't what they're for.
  const [, opening, rest] = (event.description ?? "").trim().match(/^(\d[^.]*?NY \d{5})\.?\s*([\s\S]*)$/) ?? [null, null, event.description?.trim()];
  const where = opening ?? address;
  const name = event.title.trim();
  return {
    key: nameKey({ name, date: event.date }),
    name,
    date: event.date,
    start,
    end,
    venue,
    neighborhood: neighborhoodFor(venue),
    type: typeFor(event.title),
    format: null,
    featuring: null,
    price: null,
    availability: null,
    link,
    description: rest || null,
    poster: posterUrl(event.imageUrl),
    notes: [where && `Address: ${where}.`, event.noAdvancedTicketSales && "No advance tickets.", !link && "No event link was listed, so this links to The Black Linkup's calendar."].filter(
      (note): note is string => !!note,
    ),
    status: null,
  };
}

// This is the site's own feed, not a published API, so check it before trusting it. A few
// bad entries are skipped, but many mean the format changed.
export function readFeed(feed: unknown, city: string, first: string, last: string): Listing[] {
  if (!Array.isArray(feed) || feed.length === 0) throw new Error("The feed isn't a list of events any more. The site may have changed.");
  const isBroken = (e: Partial<FeedEvent> | null) => typeof e?.title !== "string" || !e.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? "") || typeof e.city !== "string";
  const broken = feed.filter(isBroken);
  if (broken.length > feed.length / 20) throw new Error(`${broken.length} of ${feed.length} events have no title, date or city. The site may have changed.`);
  const seen = new Set<string>();
  return (feed as FeedEvent[])
    .filter((e) => !isBroken(e) && e.city === city && e.date >= first && e.date <= last)
    .map(toListing)
    .filter((l) => !seen.has(l.key) && seen.add(l.key))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function readBlackLinkup(first: string, last: string): Promise<Listing[]> {
  const response = await fetch(`${SITE}api/events`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`The Black Linkup returned ${response.status}`);
  return readFeed(await response.json(), "NYC", first, last);
}
