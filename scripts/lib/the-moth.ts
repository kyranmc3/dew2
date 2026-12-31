// Reads The Moth's New York listing, and each show's own page once.

import { httpUrl, simplify, type Listing, type Memory, type SourceInfo } from "./import-plan.ts";
import { parseTime } from "./notion-events.ts";
import type { Gap } from "./run-schedule.ts";
import { getPageText, openEach, plainText, readOrStop, textLines, wait, type Get, type Opened, type Pause } from "./web-pages.ts";

const SITE = "https://www.themoth.org/tickets/";
export const LISTING = `${SITE}upcoming-events?location=new-york-ny`;

const slugIn = (link: string | null) => link?.match(/themoth\.org\/tickets\/([\w-]+)/)?.[1] ?? null;

export const theMoth: SourceInfo = {
  name: "The Moth",
  fallbackLink: LISTING,
  trustAvailability: true,
  stableKeys: true, // each show keeps its own page address
  rowKey: (row) => slugIn(row.link),
};

const NEIGHBORHOODS = new Map(
  Object.entries({
    "Bell House": "Gowanus",
    "Conwell Coffee": "Financial District",
    "Crown Hill Theatre": "Crown Heights",
    "NY Society for Ethical Culture - Adler Hall": "Upper West Side",
    "NYU Skirball Center for the Performing Arts": "Greenwich Village",
    "St. Ann & The Holy Trinity Church": "Brooklyn Heights",
    "Tarrytown Music Hall": "Tarrytown",
  }).map(([venue, area]) => [simplify(venue), area]),
);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "Wed Jan 6" has no year, so it's the first one from today on where the weekday fits.
export function dateFrom(value: string | null, today: string): string | null {
  const [, weekday, month, day] = value?.match(/^(\w{3}) (\w{3}) (\d{1,2})$/) ?? [];
  if (!MONTHS.includes(month)) return null;
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const date = new Date(Date.UTC(y, MONTHS.indexOf(month), Number(day)));
    const iso = date.toISOString().slice(0, 10);
    if (iso >= today && DAYS[date.getUTCDay()] === weekday) return iso;
  }
  return null;
}

const availabilityFor = (text: string) => (/sold out/i.test(text) ? "Sold Out" : /on sale/i.test(text) ? "Not On Sale" : /buy tickets/i.test(text) ? "Available" : null);

export function readListing(html: string, today: string): { listings: Listing[]; gaps: Gap[] } {
  const cards = html
    .split('class="link-card')
    .slice(1)
    .flatMap((card) => {
      const slug = card.match(/href="https:\/\/www\.themoth\.org\/tickets\/(?!upcoming-events)([\w-]+)"/)?.[1];
      return slug ? [{ slug, card }] : [];
    });
  const listings = cards.flatMap(({ slug, card }): Listing[] => {
    const name = plainText(card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1]);
    const day = plainText(card.match(/<span class="font-bold">([\s\S]*?)<\/span>/)?.[1]);
    const date = dateFrom(day, today);
    if (!name || !date) return [];
    const below = card.slice(card.indexOf("</h2>"));
    const place = plainText(below.match(/<p class="[^"]*">([\s\S]*?)<\/p>/)?.[1]);
    const venue = place?.replace(/\s*\((?:18|21)\+\)/, "") ?? null;
    const button = plainText(below.slice(below.indexOf("</p>")).split("</div>").slice(0, 4).join(" ")) ?? "";
    const onSale = button.match(/on sale (\w{3} \w+ \d{1,2}, \d{1,2}(?::\d{2})?\s*[AP]M)/i)?.[1];
    const images = card.match(/srcset="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&").split(/\s\d+w(?:,\s*|$)/).filter(Boolean);
    return [
      {
        key: slug,
        name,
        date,
        start: null,
        end: null,
        venue,
        neighborhood: (venue && NEIGHBORHOODS.get(simplify(venue))) || null,
        type: "Storytelling",
        format: null,
        featuring: null,
        price: null,
        availability: availabilityFor(button),
        link: SITE + slug,
        description: null,
        poster: httpUrl(images?.at(-1))?.href ?? null,
        notes: [onSale && `Tickets go on sale ${onSale}.`, /21\+/.test(place ?? "") && "21+."].filter((note): note is string => !!note),
        status: null,
      },
    ];
  });
  if (listings.length === 0 || cards.length - listings.length > cards.length / 10) {
    throw new Error(`${cards.length - listings.length} of ${cards.length} Moth shows have no name or date. The site may have changed.`);
  }
  listings.sort((a, b) => a.date.localeCompare(b.date));
  // The page says how many shows there are. If it lists fewer, the later ones are cut off.
  const total = Number(html.match(/>\s*(\d+) results?\s*</)?.[1] ?? cards.length);
  return { listings, gaps: total > cards.length ? [{ from: listings.at(-1)!.date, to: "9999-12-31" }] : [] };
}

export function readShow(html: string): Partial<Listing> | null {
  const lines = textLines(html);
  if (!lines.some((line) => /^(stories begin|doors open):|^location$/i.test(line))) return null;
  const time = (label: string) => {
    const [, clock, half] = lines.map((line) => line.match(new RegExp(`^${label}:\\s*(\\d{1,2}(?::\\d{2})?)\\s*([ap]m)`, "i"))).find(Boolean) ?? [];
    const text = clock ? `${clock} ${half.toUpperCase()}` : null;
    return parseTime(text) ? text : null;
  };
  const doors = time("doors open");
  // Under "Location" come the venue, the street, then the city and zip code.
  const at = lines.findIndex((line, i) => line === "Location" && /, [A-Z]{2} \d{5}/.test(lines[i + 3] ?? ""));
  const address = at < 0 ? null : `${lines[at + 2]}, ${lines[at + 3]}`;
  return { start: time("stories begin"), notes: [doors && `Doors ${doors}.`, address && `Address: ${address}.`].filter((note): note is string => !!note) };
}

export type MothRead = Opened & { listings: Listing[]; gaps: Gap[] };

export async function readTheMoth({ memory, today }: { memory: Memory[]; today: string }, get: Get = getPageText, pause: Pause = wait): Promise<MothRead> {
  const { listings, gaps } = readListing(await readOrStop(get, LISTING, "The Moth's listing"), today);
  // Each page is opened once, or again if its times weren't up yet.
  const known = new Map(memory.map((m) => [m.source_key, m]));
  const toOpen = listings.filter((l) => !known.get(l.key)?.page_checked_on || !known.get(l.key)!.last_seen.start);
  const read = (body: string, l: Listing) => {
    const show = readShow(body);
    return show && { ...show, notes: [...show.notes!, ...l.notes] };
  };
  return { listings, gaps, ...(await openEach(toOpen, read, { today, get, pause })) };
}
