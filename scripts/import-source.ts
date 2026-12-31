// Checks one source for new and changed events, and saves them to the Notion Activity
// Database. It never deletes, and edits made in Notion win. Run `npm run sync` afterward.
//
//   npm run import -- black-linkup              preview, changes nothing
//   npm run import -- black-linkup --write      saves to Notion and the run history
//   npm run import -- babys-all-right --write
//
// The daily job adds --if-needed, which skips a source that already succeeded today.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appendFileSync } from "node:fs";
import { todayInNewYork } from "../src/lib/weeks/format.ts";
import { babys, readBabys } from "./lib/babys.ts";
import { blackLinkup, readBlackLinkup } from "./lib/black-linkup.ts";
import { newMemory, newPage, planImport, type Listing, type Memory, type SourceInfo } from "./lib/import-plan.ts";
import { DATA_SOURCE_ID, fetchPages, getPage, notion, requireEnv } from "./lib/notion-api.ts";
import { weekDays, windowMondays } from "./lib/notion-events.ts";
import { blockedForDays, blockedToday, finishRun, isLowCount, isPublicLog, readHistory, readMemory, saveMemory, shouldAlert, startRun, succeededToday, triggeredBy, type Run } from "./lib/run-history.ts";

const today = todayInNewYork();
const windowEnd = weekDays(windowMondays(today).at(-1)!).at(-1)!;

type Read = { listings: Listing[]; checkedOn?: Map<string, string>; blockedBy?: string | null; opened?: number };
type Source = { info: SourceInfo; last: string | null; read: (context: { memory: Memory[]; history: Run[] }) => Promise<Read> };
const SOURCES: Record<string, Source> = {
  // Its dates further out are often wrong by a year, so it stops at the end of dew's window.
  "black-linkup": { info: blackLinkup, last: windowEnd, read: async () => ({ listings: await readBlackLinkup(today, windowEnd) }) },
  "babys-all-right": { info: babys, last: null, read: ({ memory, history }) => readBabys({ memory, today, windowEnd, openPages: !blockedToday(history, today) }) },
};

const source = SOURCES[process.argv[2]];
if (!source) throw new Error(`Pass a source: ${Object.keys(SOURCES).join(" or ")}`);
const { info } = source;
const write = process.argv.includes("--write");

const say = (line: string) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
};

async function commitmentsAmong(supabase: SupabaseClient, pageIds: string[]): Promise<number> {
  if (pageIds.length === 0) return 0;
  const { data, error } = await supabase.from("plan_entries").select("event_id").in("event_id", pageIds.map((id) => id.replaceAll("-", "")));
  if (error) throw new Error(`Commitments couldn't be checked: ${error.message}`);
  return data.length;
}

async function run(supabase: SupabaseClient, history: Run[]) {
  const memory = await readMemory(supabase, info.name);
  const { listings, checkedOn, blockedBy = null, opened } = await source.read({ memory, history });
  if (listings.length === 0) throw new Error("No events were listed. The site may have changed.");
  const isLow = isLowCount(listings.length, history, today);
  const furthest = listings.at(-1)!.date;

  // Notion rows can sit outside the dates the source lists, for example after a show moves.
  const end = [furthest, source.last ?? "", ...memory.map((m) => m.event_date)].sort().at(-1)!;
  const pages = await fetchPages(today, end);
  const have = new Set(pages.map((p) => p.id));
  const listed = new Set(listings.map((l) => l.key));
  for (const m of memory) {
    if (!m.notion_page_id || have.has(m.notion_page_id) || !listed.has(m.source_key)) continue;
    const page = await getPage(m.notion_page_id);
    if (page) pages.push(page);
  }

  const plan = planImport({ info, listings, memory, pages, today, last: source.last, isComplete: !isLow, checkedOn });

  if (write) {
    // One at a time, to stay under Notion's rate limit. Each is remembered right after it's
    // saved, so if this stops partway, the next run picks up where it left off.
    for (const l of plan.create) {
      const page = await notion("POST", "pages", { parent: { type: "data_source_id", data_source_id: DATA_SOURCE_ID }, ...newPage(l, info) });
      await saveMemory(supabase, info.name, [newMemory(l, page.id, checkedOn?.get(l.key) ?? null)]);
    }
    for (const u of plan.update) {
      await notion("PATCH", `pages/${u.pageId}`, { properties: u.properties });
      await saveMemory(supabase, info.name, [u.memory]);
    }
    await saveMemory(supabase, info.name, plan.remember);
  }

  const counts = { found: listings.length, added: plan.create.length, updated: plan.update.length, flagged: plan.flagged.length, furthest_date: furthest };
  const details = {
    isLow,
    isBlocked: blockedBy !== null,
    ...(blockedBy ? { blockedBy } : {}),
    ...(opened === undefined ? {} : { pagesOpened: opened }),
    unchanged: plan.unchanged,
    linked: plan.linked,
    deletedInNotion: plan.deleted,
    added: plan.create.map((l) => `${l.name} (${l.date})`),
    updated: plan.update.map((u) => `${u.name} (${u.date}): ${u.changes.join("; ")}`),
    flagged: plan.flagged.map((f) => `${f.name} (${f.date}): ${f.flag}`),
    kept: plan.kept,
    elsewhere: plan.elsewhere,
  };
  return { counts, details, flaggedPages: plan.flagged.map((f) => f.pageId) };
}

const supabase = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
const history = await readHistory(supabase, info.name);

if (!write) {
  const { counts, details } = await run(supabase, history);
  console.log(JSON.stringify({ ...counts, ...details }, null, 2));
  console.log("Preview only. Nothing was changed. Add --write to save.");
} else if (process.argv.includes("--if-needed") && succeededToday(history, today)) {
  say(`${info.name}: already succeeded today, so it was skipped.`);
} else {
  const trigger = triggeredBy();
  const id = await startRun(supabase, info.name, today);
  try {
    const { counts, details, flaggedPages } = await run(supabase, history);
    const committed = await commitmentsAmong(supabase, flaggedPages);
    const isStuck = details.isBlocked && blockedForDays(history, today);
    const result = details.isLow || isStuck ? "needs_attention" : "succeeded";
    const alerted = shouldAlert({ result, hasFlaggedCommitment: committed > 0, trigger, history, today });
    await finishRun(supabase, id, { result, alerted, ...counts, details: { ...details, flaggedCommitments: committed } });
    say(`${info.name}: ${result.replace("_", " ")}. ${counts.found} found, ${counts.added} added, ${counts.updated} updated, ${counts.flagged} flagged.`);
    if (!isPublicLog()) for (const line of [...details.added.map((a) => `Added: ${a}`), ...details.updated.map((u) => `Updated: ${u}`), ...details.flagged.map((f) => `Flagged: ${f}`), ...details.kept.map((k) => `Kept: ${k}`)]) console.log(line);
    if (details.isLow) say("It found less than half as many events as usual.");
    if (isStuck) say("Its event pages have been blocked for three days.");
    // GitHub emails when a job fails, so failing on purpose is how alerts are sent.
    if (alerted) {
      say("Something needs a look. The details are in the run history.");
      process.exitCode = 1;
    }
  } catch (error) {
    const message = (error as Error).message;
    const alerted = shouldAlert({ result: "failed", hasFlaggedCommitment: false, trigger, history, today });
    await finishRun(supabase, id, { result: "failed", alerted, details: { error: message } });
    say(`${info.name}: failed. ${message}`);
    if (alerted) process.exitCode = 1;
    else say("The next scheduled run will try again.");
  }
}
