// Shared access to the Notion Activity Database.

import type { NotionPage } from "./notion-events.ts";

export const DATA_SOURCE_ID = "40ae9a68-b53c-8012-adfc-000bc54e0785";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing from .env.local`);
  return value;
}

export async function notion(method: "GET" | "POST" | "PATCH", path: string, body?: unknown) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${requireEnv("NOTION_TOKEN")}`, "Notion-Version": "2025-09-03", "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return response.json();
    // Rate-limited requests were never carried out, so they're safe to repeat.
    if (response.status === 429 && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, Number(response.headers.get("retry-after") ?? 1) * 1000));
      continue;
    }
    const hint = response.status === 401 ? " Check NOTION_TOKEN." : response.status === 404 ? " Share the Activity Database with the integration." : "";
    const detail = response.status === 400 ? ` ${(await response.json()).message}` : "";
    throw new Error(`Notion returned ${response.status}.${hint}${detail}`);
  }
}

// Null if the page was deleted.
export async function getPage(id: string): Promise<NotionPage | null> {
  try {
    const page = await notion("GET", `pages/${id}`);
    return page.in_trash || page.archived ? null : page;
  } catch (error) {
    if ((error as Error).message.startsWith("Notion returned 404")) return null;
    throw error;
  }
}

export async function fetchPages(first: string, last: string): Promise<NotionPage[]> {
  const pages: NotionPage[] = [];
  let cursor: string | undefined;
  do {
    const body = await notion("POST", `data_sources/${DATA_SOURCE_ID}/query`, {
      page_size: 100,
      start_cursor: cursor,
      filter: { and: [{ property: "Date", date: { on_or_after: first } }, { property: "Date", date: { on_or_before: last } }] },
    });
    pages.push(...body.results);
    cursor = body.has_more ? body.next_cursor : undefined;
  } while (cursor);
  return pages;
}
