// Turns The Black Linkup's event feed into Activity Database rows.

import { parseTime, toEventRow, type NotionPage } from "./notion-events.ts";

export const SITE = "https://theblacklinkup-events.co/";
export const SOURCE = "Black Link Up";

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

export type Listing = {
  name: string;
  date: string;
  start: string | null;
  end: string | null;
  venue: string | null;
  neighborhood: string | null;
  type: string;
  link: string;
  description: string | null;
  poster: string | null;
  notes: string[];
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

const simplify = (value: string) => value.toLowerCase().replaceAll("&", "and").replace(/[^a-z0-9]+/g, "");
const NEIGHBORHOODS = new Map(Object.entries(VENUES).flatMap(([area, venues]) => venues.map((v) => [simplify(v), area] as const)));

// The first match wins. These are guesses from the title, so they're only used for new
// rows or blanks, and never replace a type set in Notion.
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

function httpUrl(value: string | null | undefined, base?: string): URL | null {
  try {
    const url = new URL(value ?? "", base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

export function cleanLink(value?: string | null): string | null {
  const url = value ? httpUrl(value) : null;
  if (!url) return null;
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|utm[A-Z]|fbclid$|igsh$|aff$)/.test(key)) url.searchParams.delete(key);
  return url.href;
}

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
  return {
    name: event.title.trim(),
    date: event.date,
    start,
    end,
    venue,
    neighborhood: neighborhoodFor(venue),
    type: typeFor(event.title),
    link: link ?? SITE,
    description: rest || null,
    poster: posterUrl(event.imageUrl),
    notes: [where && `Address: ${where}.`, event.noAdvancedTicketSales && "No advance tickets.", !link && "No event link was listed, so this links to The Black Linkup's calendar."].filter(
      (note): note is string => !!note,
    ),
  };
}

// This is the site's own feed, not a published API, so check it before trusting it.
export function readFeed(feed: unknown, city: string, first: string, last: string): Listing[] {
  if (!Array.isArray(feed) || feed.length === 0) throw new Error("The feed isn't a list of events any more. The site may have changed.");
  const broken = feed.filter((e) => typeof e?.title !== "string" || !e.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(e?.date) || typeof e?.city !== "string");
  if (broken.length) throw new Error(`${broken.length} of ${feed.length} events have no title, date or city. The site may have changed.`);
  const seen = new Set<string>();
  return (feed as FeedEvent[])
    .filter((e) => e.city === city && e.date >= first && e.date <= last)
    .map(toListing)
    .filter((l) => !seen.has(key(l)) && seen.add(key(l)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

const key = (e: { name: string; date: string }) => `${e.date} ${simplify(e.name) || e.name}`;

const rich = (value: string) => ({ rich_text: [{ text: { content: value.slice(0, 2000) } }] });
const select = (name: string) => ({ select: { name } });
const files = (url: string) => ({ files: [{ type: "external", name: "poster", external: { url } }] });

export function newPage(l: Listing) {
  const properties: Record<string, unknown> = {
    Name: { title: [{ text: { content: l.name } }] },
    Date: { date: { start: l.date } },
    Source: select(SOURCE),
    Type: select(l.type),
    "Source Link": { url: l.link },
    Interest: select("-"),
  };
  if (l.start) properties["Start Time"] = rich(l.start);
  if (l.end) properties["End Time"] = rich(l.end);
  if (l.venue) properties["Venue"] = rich(l.venue);
  if (l.neighborhood) properties["Neighborhood"] = select(l.neighborhood);
  if (l.description) properties["Description"] = rich(l.description);
  if (l.poster) properties["Poster or Image"] = files(l.poster);
  return { properties, children: l.notes.length ? [{ type: "paragraph", paragraph: rich(l.notes.join(" ")) }] : [] };
}

export type Update = { id: string; label: string; properties: Record<string, unknown>; changes: string[] };
export type Plan = { create: Listing[]; update: Update[]; unchanged: number; elsewhere: string[]; missing: string[] };

// The feed's ids are spreadsheet row numbers that shift, so rows are matched by date and
// name, then by date and link in case the event was renamed.
export function planImport(listings: Listing[], pages: NotionPage[]): Plan {
  const rows = pages.flatMap((page) => {
    const { row, poster } = toEventRow(page);
    return row ? [{ row, poster, page }] : [];
  });
  const mine = rows.filter((r) => r.row.source === SOURCE);
  const others = rows.filter((r) => r.row.source !== SOURCE);
  const used = new Set<string>();
  const matches = new Map<Listing, (typeof rows)[number]>();
  const claim = (l: Listing, found: typeof rows) => {
    if (found.length !== 1) return;
    matches.set(l, found[0]);
    used.add(found[0].row.id);
  };
  for (const l of listings) claim(l, mine.filter((r) => !used.has(r.row.id) && key({ name: r.row.name, date: r.row.event_date }) === key(l)).slice(0, 1));
  const sameLink = (l: Listing) => (r: (typeof rows)[number]) => l.link !== SITE && r.row.event_date === l.date && cleanLink(r.row.link) === l.link;
  for (const l of listings) if (!matches.has(l)) claim(l, mine.filter((r) => !used.has(r.row.id) && sameLink(l)(r)));

  const plan: Plan = { create: [], update: [], unchanged: 0, elsewhere: [], missing: [] };
  for (const l of listings) {
    const match = matches.get(l);
    if (!match) {
      const other = others.find((r) => sameLink(l)(r) || key({ name: r.row.name, date: r.row.event_date }) === key(l));
      if (other) plan.elsewhere.push(`${l.name} (${l.date}), from ${other.row.source ?? "no source"}`);
      else plan.create.push(l);
      continue;
    }
    const { row, poster, page } = match;
    const properties: Record<string, unknown> = {};
    const changes: string[] = [];
    const set = (property: string, value: unknown, from: string | null, to: string) => {
      properties[property] = value;
      changes.push(`${property}: ${from ?? "blank"} to ${to}`);
    };
    // Facts follow the feed when it has them.
    if (row.name !== l.name) set("Name", { title: [{ text: { content: l.name } }] }, row.name, l.name);
    if (l.start && parseTime(l.start) !== row.start_time) set("Start Time", rich(l.start), row.start_time, l.start);
    if (l.end && parseTime(l.end) !== row.end_time) set("End Time", rich(l.end), row.end_time, l.end);
    if (cleanLink(row.link) !== l.link && (l.link !== SITE || !row.link)) set("Source Link", { url: l.link }, row.link, l.link);
    // An uploaded poster was chosen by hand, so it stays.
    const uploaded = !!page.properties["Poster or Image"]?.files?.[0]?.file;
    if (l.poster && !uploaded && new URL(l.poster).pathname !== poster?.source) set("Poster or Image", files(l.poster), poster ? "old poster" : null, "new poster");
    // Everything else is only filled in when blank, so edits made in Notion stay.
    if (!row.venue && l.venue) set("Venue", rich(l.venue), null, l.venue);
    if (!row.neighborhood && l.neighborhood) set("Neighborhood", select(l.neighborhood), null, l.neighborhood);
    if (!row.type) set("Type", select(l.type), null, l.type);
    if (!row.description && l.description) set("Description", rich(l.description), null, l.description);
    if (changes.length) plan.update.push({ id: page.id, label: `${l.name} (${l.date})`, properties, changes });
    else plan.unchanged += 1;
  }
  plan.missing = mine.filter((r) => !used.has(r.row.id)).map((r) => `${r.row.name} (${r.row.event_date})`);
  return plan;
}
