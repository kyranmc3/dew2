// The rules every automated source shares: what to add, what to update, and what to leave
// alone because it was edited or deleted by hand in Notion.
//
// dew remembers what each source last said about each event. If Notion still matches that,
// nobody has edited it, so a change at the source is safe to copy. If it doesn't match, the
// edit was made by hand, and it stays.

import type { Gap } from "./run-schedule.ts";
import { parseTime, toEventRow, type EventRow, type NotionPage } from "./notion-events.ts";

export type Listing = {
  key: string; // identifies the event at its source
  name: string;
  date: string;
  start: string | null;
  end: string | null;
  venue: string | null;
  neighborhood: string | null;
  type: string | null;
  format: string | null;
  featuring: string | null;
  price: number | null;
  availability: string | null;
  link: string | null;
  description: string | null;
  poster: string | null;
  notes: string[]; // for the page body, when the event is added
  status: "postponed" | "cancelled" | null;
};

type Field = Exclude<keyof Listing, "key" | "notes" | "status">;
type Value = string | number | null;
type Seen = Partial<Record<Field, Value>>;
export type Flag = "missing" | "postponed" | "cancelled";

export type SourceInfo = {
  name: string; // the Source option in Notion
  fallbackLink: string; // used when an event has no link of its own
  fallbackPoster?: string; // the same, for images
  trustAvailability?: boolean; // take availability from the source when linking a row that was already in Notion
  stableKeys: boolean; // whether a key survives a rename or a new date
  rowKey: (row: EventRow) => string | null; // the key for a row that's already in Notion
};

export type Memory = {
  id?: number;
  source_key: string;
  notion_page_id: string | null;
  event_date: string;
  last_seen: Seen;
  missed_runs: number;
  flag: Flag | null;
  page_checked_on: string | null;
};

export type Update = { name: string; date: string; pageId: string; properties: Record<string, unknown>; changes: string[]; memory: Memory };
export type Flagged = { name: string; date: string; pageId: string; flag: Flag };
export type Plan = {
  create: Listing[];
  update: Update[];
  remember: Memory[]; // everything else to save, once the changes above are made
  flagged: Flagged[];
  kept: string[]; // differences left alone, because Notion's version wins
  elsewhere: string[]; // already in dew from another source
  linked: number; // rows that were in Notion before dew started remembering
  unchanged: number;
  deleted: number; // deleted by hand, so not added again
};

export const simplify = (value: string) => value.toLowerCase().replaceAll("&", "and").replace(/[^a-z0-9]+/g, "");
export const nameKey = (e: { name: string; date: string }) => `${e.date} ${simplify(e.name) || e.name}`;

export function httpUrl(value: string | null | undefined, base?: string): URL | null {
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

const rich = (value: Value) => ({ rich_text: [{ text: { content: String(value).slice(0, 2000) } }] });
const select = (value: Value) => ({ select: { name: String(value) } });

const PROPERTIES: Record<Field, { property: string; write: (value: Value) => unknown }> = {
  name: { property: "Name", write: (v) => ({ title: [{ text: { content: String(v).slice(0, 2000) } }] }) },
  date: { property: "Date", write: (v) => ({ date: { start: v } }) },
  start: { property: "Start Time", write: rich },
  end: { property: "End Time", write: rich },
  venue: { property: "Venue", write: rich },
  neighborhood: { property: "Neighborhood", write: select },
  type: { property: "Type", write: select },
  format: { property: "Format", write: select },
  featuring: { property: "Featuring", write: rich },
  price: { property: "Price", write: (v) => ({ number: v }) },
  availability: { property: "Availability", write: select },
  link: { property: "Source Link", write: (v) => ({ url: v }) },
  description: { property: "Description", write: rich },
  poster: { property: "Poster or Image", write: (v) => ({ files: [{ type: "external", name: "poster", external: { url: v } }] }) },
};
const FIELDS = Object.keys(PROPERTIES) as Field[];

// Worth reporting when a row that was already in Notion differs from its source. The rest
// were often written by hand, so differences there are expected.
const FACTS: Field[] = ["date", "start", "end", "price", "availability"];

// Puts both sides in the same form, so "7 PM" and "7:00 PM" count as the same time.
function comparable(field: Field, value: Value | undefined): Value {
  if (value === null || value === undefined || value === "") return null;
  if (field === "price") return Number(value);
  const text = String(value).slice(0, 2000).trim();
  if (field === "start" || field === "end") return parseTime(text) ?? text;
  if (field === "link") return cleanLink(text) ?? text;
  // Query strings on image links can change without the image changing.
  if (field === "poster") return httpUrl(text)?.pathname ?? text;
  return text;
}
const same = (field: Field, a: Value | undefined, b: Value | undefined) => comparable(field, a) === comparable(field, b);

function inNotion(field: Field, row: EventRow, page: NotionPage, info: SourceInfo): Value {
  if (field === "poster") {
    const file = page.properties["Poster or Image"]?.files?.[0];
    // An uploaded poster was chosen by hand, so it never matches the source's.
    const url = file?.external?.url ?? null;
    return file?.file ? "uploaded by hand" : url === info.fallbackPoster ? null : url;
  }
  if (field === "link") return row.link === info.fallbackLink ? null : row.link;
  if (field === "date") return row.event_date;
  if (field === "start") return row.start_time ?? null;
  if (field === "end") return row.end_time ?? null;
  return row[field];
}

// A blank from the source never replaces something it said before.
const seenIn = (l: Listing, before: Seen = {}): Seen => Object.fromEntries(FIELDS.map((f) => [f, l[f] ?? before[f] ?? null]));

export function newPage(l: Listing, info: SourceInfo) {
  const properties: Record<string, unknown> = { Source: select(info.name), Interest: select("-") };
  for (const field of FIELDS) if (l[field] !== null) properties[PROPERTIES[field].property] = PROPERTIES[field].write(l[field]);
  if (!l.link) properties["Source Link"] = { url: info.fallbackLink };
  if (!l.poster && info.fallbackPoster) properties["Poster or Image"] = PROPERTIES.poster.write(info.fallbackPoster);
  return { properties, children: l.notes.length ? [{ type: "paragraph", paragraph: rich(l.notes.join(" ")) }] : [] };
}

export const newMemory = (l: Listing, pageId: string | null, checkedOn: string | null): Memory => ({
  source_key: l.key,
  notion_page_id: pageId,
  event_date: l.date,
  last_seen: seenIn(l),
  missed_runs: 0,
  flag: l.status,
  page_checked_on: checkedOn,
});

const MISSES_BEFORE_FLAG = 2;

export type PlanInput = {
  info: SourceInfo;
  listings: Listing[];
  memory: Memory[];
  pages: NotionPage[]; // must include the page for every listed event dew remembers, if it still exists
  today: string;
  last: string | null; // the last day this source was read for, or null for everything it lists
  gaps?: Gap[]; // dates the source couldn't show, so events there aren't missing
  isComplete: boolean; // false when the source returned suspiciously little
  checkedOn?: Map<string, string>; // keys whose own page was opened, and the date
};

export function planImport({ info, listings, memory, pages, today, last, gaps = [], isComplete, checkedOn = new Map() }: PlanInput): Plan {
  const plan: Plan = { create: [], update: [], remember: [], flagged: [], kept: [], elsewhere: [], linked: 0, unchanged: 0, deleted: 0 };
  const rows = pages.flatMap((page) => {
    const { row } = toEventRow(page);
    return row ? [{ row, page }] : [];
  });
  type Row = (typeof rows)[number];
  const rowById = new Map(rows.map((r) => [r.page.id, r]));
  const pageIds = new Set(pages.map((p) => p.id));

  // Match each listing to what dew remembers.
  const matched = new Map<Listing, Memory>();
  const used = new Set<Memory>();
  const pair = (l: Listing, m: Memory) => {
    matched.set(l, m);
    used.add(m);
  };
  const byKey = new Map(memory.map((m) => [m.source_key, m]));
  for (const l of listings) if (byKey.has(l.key)) pair(l, byKey.get(l.key)!);
  if (!info.stableKeys) {
    // The key changes with the name or date, so look for the same link instead. Only a
    // single possible match on both sides counts, because a series can share one link.
    const isRename = (l: Listing, m: Memory) => m.event_date === l.date;
    // Only for one-off events. When a series drops one date and adds another, that isn't a move.
    const memoryName = (m: Memory) => simplify(String(m.last_seen.name ?? ""));
    const isMove = (l: Listing, m: Memory) =>
      m.event_date > today &&
      memoryName(m) === simplify(l.name) &&
      listings.filter((other) => simplify(other.name) === simplify(l.name)).length === 1 &&
      memory.filter((other) => memoryName(other) === simplify(l.name)).length === 1;
    for (const test of [isRename, isMove]) {
      const fits = (l: Listing, m: Memory) => !!l.link && same("link", l.link, m.last_seen.link) && test(l, m);
      const openListings = listings.filter((l) => !matched.has(l));
      const openMemory = memory.filter((m) => !used.has(m));
      for (const l of openListings) {
        const candidates = openMemory.filter((m) => fits(l, m));
        if (candidates.length === 1 && openListings.filter((other) => fits(other, candidates[0])).length === 1) pair(l, candidates[0]);
      }
    }
    // Some keys and links include the start time, so a new time changes both.
    const isRetimed = (l: Listing, m: Memory) => m.event_date === l.date && memoryName(m) !== "" && memoryName(m) === simplify(l.name);
    const openListings = listings.filter((l) => !matched.has(l));
    const openMemory = memory.filter((m) => !used.has(m));
    for (const l of openListings) {
      const candidates = openMemory.filter((m) => isRetimed(l, m));
      if (candidates.length === 1 && openListings.filter((other) => isRetimed(other, candidates[0])).length === 1) pair(l, candidates[0]);
    }
  }

  // Rows dew has no source details for yet, such as ones added by hand or by Claude.
  const known = new Set(memory.filter((m) => m.notion_page_id && Object.keys(m.last_seen).length > 0).map((m) => m.notion_page_id));
  const mine = rows.filter((r) => r.row.source === info.name && !known.has(r.page.id));
  const others = rows.filter((r) => r.row.source !== info.name && !known.has(r.page.id));
  const claimed = new Set<Row>();
  const sameName = (l: Listing, r: Row) => nameKey({ name: r.row.name, date: r.row.event_date }) === nameKey(l);
  const sameLink = (l: Listing, r: Row) => !!l.link && r.row.event_date === l.date && same("link", r.row.link, l.link);
  const claims = new Map<Listing, Row>();
  for (const test of [(l: Listing, r: Row) => info.rowKey(r.row) === l.key, sameName, sameLink]) {
    for (const l of listings) {
      if (claims.has(l) || (matched.has(l) && Object.keys(matched.get(l)!.last_seen).length > 0)) continue;
      const found = mine.filter((r) => !claimed.has(r) && test(l, r));
      if (found.length === 0 || (test === sameLink && found.length > 1)) continue;
      claims.set(l, found[0]);
      claimed.add(found[0]);
    }
  }

  const label = (e: { name: string; date: string }) => `${e.name} (${e.date})`;
  for (const l of listings) {
    const checked = checkedOn.get(l.key) ?? matched.get(l)?.page_checked_on ?? null;
    const claim = claims.get(l);
    if (claim) {
      // The first time dew sees a row that was already in Notion, it only takes notes.
      const placeholder = memory.find((m) => m.notion_page_id === claim.page.id);
      if (placeholder) used.add(placeholder);
      const linked = { ...newMemory(l, claim.page.id, checked), id: placeholder?.id };
      const wasAvailable = inNotion("availability", claim.row, claim.page, info);
      const isRefreshed = !!info.trustAvailability && l.availability !== null && !same("availability", l.availability, wasAvailable);
      if (isRefreshed) {
        const properties = { Availability: PROPERTIES.availability.write(l.availability) };
        plan.update.push({ name: l.name, date: l.date, pageId: claim.page.id, properties, changes: [`Availability: ${wasAvailable ?? "blank"} to ${l.availability}`], memory: linked });
      } else plan.remember.push(linked);
      plan.linked += 1;
      for (const field of FACTS) {
        if (field === "availability" && isRefreshed) continue;
        const now = inNotion(field, claim.row, claim.page, info);
        if (l[field] !== null && !same(field, l[field], now)) plan.kept.push(`${label(l)}: ${PROPERTIES[field].property} is ${now ?? "blank"} in Notion, ${l[field]} at the source`);
      }
      if (l.status) plan.flagged.push({ name: l.name, date: l.date, pageId: claim.page.id, flag: l.status });
      continue;
    }

    const m = matched.get(l);
    if (!m) {
      const other = others.find((r) => sameLink(l, r) || sameName(l, r));
      if (other) {
        plan.elsewhere.push(`${label(l)}, from ${other.row.source ?? "no source"}`);
        plan.remember.push(newMemory(l, null, checked));
      } else if (!l.status) plan.create.push(l);
      continue;
    }

    const next: Memory = { ...m, source_key: l.key, event_date: l.date, last_seen: seenIn(l, m.last_seen), missed_runs: 0, flag: l.status, page_checked_on: checked };
    const match = m.notion_page_id ? rowById.get(m.notion_page_id) : undefined;
    if (!match) {
      if (m.notion_page_id && !pageIds.has(m.notion_page_id)) plan.deleted += 1;
      plan.remember.push(next);
      continue;
    }
    if (l.status && l.status !== m.flag) plan.flagged.push({ name: l.name, date: l.date, pageId: match.page.id, flag: l.status });
    const properties: Record<string, unknown> = {};
    const changes: string[] = [];
    for (const field of FIELDS) {
      const now = l[field];
      const before = m.last_seen[field];
      const current = inNotion(field, match.row, match.page, info);
      if (now === null || same(field, now, before) || same(field, now, current)) continue;
      const { property, write } = PROPERTIES[field];
      if (same(field, current, before)) {
        properties[property] = write(now);
        changes.push(`${property}: ${before ?? "blank"} to ${now}`);
      } else plan.kept.push(`${label(l)}: ${property} is ${current ?? "blank"} in Notion, now ${now} at the source`);
    }
    if (changes.length) plan.update.push({ name: l.name, date: l.date, pageId: match.page.id, properties, changes, memory: next });
    else {
      plan.unchanged += 1;
      plan.remember.push(next);
    }
  }

  // Events the source has dropped. Today's are left out, because sites often take them down
  // once they start. A short read can't be trusted to say what's gone.
  if (!isComplete) return plan;
  const expected = (date: string) => date > today && (!last || date <= last) && !gaps.some((g) => date >= g.from && date <= g.to);
  for (const m of memory) {
    if (used.has(m) || !m.notion_page_id || !expected(m.event_date)) continue;
    const match = rowById.get(m.notion_page_id);
    if (!match) continue;
    const missed_runs = m.missed_runs + 1;
    const isMissing = missed_runs >= MISSES_BEFORE_FLAG;
    if (isMissing && m.flag !== "missing") plan.flagged.push({ name: match.row.name, date: match.row.event_date, pageId: match.page.id, flag: "missing" });
    plan.remember.push({ ...m, missed_runs, flag: isMissing ? "missing" : m.flag });
  }
  const taken = new Set([...memory.map((m) => m.source_key), ...listings.map((l) => l.key)]);
  const placeholders = new Set(memory.map((m) => m.notion_page_id));
  for (const r of mine) {
    if (claimed.has(r) || placeholders.has(r.page.id) || !expected(r.row.event_date)) continue;
    const key = info.rowKey(r.row);
    const source_key = key && !taken.has(key) ? key : `page:${r.page.id}`;
    taken.add(source_key);
    plan.remember.push({ source_key, notion_page_id: r.page.id, event_date: r.row.event_date, last_seen: {}, missed_runs: 1, flag: null, page_checked_on: null });
  }
  return plan;
}
