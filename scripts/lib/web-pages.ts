// Reads public web pages, one at a time and with pauses in between.

import type { Listing } from "./import-plan.ts";

export type Get = (url: string) => Promise<{ status: number; body: string }>;
export type Pause = (ms: number) => Promise<unknown>;

export const getPageText: Get = async (url) => {
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; event-reader/1.0)" }, signal: AbortSignal.timeout(60000) });
  return { status: response.status, body: await response.text() };
};
export const wait: Pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readOrStop(get: Get, url: string, name: string): Promise<string> {
  const { status, body } = await get(url);
  if (status !== 200) throw new Error(`${name} returned ${status}.`);
  return body;
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", eacute: "é" };
const decode = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) =>
    decimal || hex ? String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)) : (ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? all),
  );

export function plainText(html: string | undefined): string | null {
  return decode((html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() || null;
}

// The visible text, one line for each piece of the page.
export const textLines = (html: string): string[] =>
  decode(html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "\n"))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

// "18:30" becomes "6:30 PM", the way times are written in Notion.
export function clockTime(value: string | null | undefined): string | null {
  const [, hours, minutes] = value?.match(/^(\d{2}):(\d{2})/) ?? [];
  if (!hours || Number(hours) > 23 || Number(minutes) > 59) return null;
  return `${Number(hours) % 12 || 12}:${minutes} ${Number(hours) < 12 ? "AM" : "PM"}`;
}

export type Opened = { checkedOn: Map<string, string>; blockedBy: string | null; opened: number };

// Opens each event's own page and adds its details to the listing. `read` returns null when
// a page isn't what it should be. Being refused means stop for the day, not try harder.
export async function openEach(listings: Listing[], read: (body: string, l: Listing) => Partial<Listing> | null, { today, get, pause }: { today: string; get: Get; pause: Pause }): Promise<Opened> {
  const result: Opened = { checkedOn: new Map(), blockedBy: null, opened: 0 };
  let failures = 0;
  for (const l of listings) {
    await pause(3000);
    const page = await get(l.link!).catch(() => null);
    result.opened += 1;
    if (page && (page.status === 403 || page.status === 429)) return { ...result, blockedBy: `status ${page.status}` };
    const details = page?.status === 200 ? read(page.body, l) : null;
    if (details) {
      Object.assign(l, details);
      result.checkedOn.set(l.key, today);
    } else if ((failures += 1) >= 3) return { ...result, blockedBy: `unreadable pages, last status ${page?.status ?? "none"}` };
  }
  return result;
}
