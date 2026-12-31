// Checks one source for new and changed events, and saves them to the Notion Activity
// Database. It never deletes, and edits made in Notion win. Run `npm run sync` afterward.
//
//   npm run import -- black-linkup              preview, changes nothing
//   npm run import -- black-linkup --write      saves to Notion and the run history
//   npm run import -- babys-all-right --write
//
// Lectures on Tap, The Moth and Recess Grove post a month at a time, so they aren't read
// every day. The daily job adds --if-needed, which only runs a source when it's due.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appendFileSync } from "node:fs";
import { todayInNewYork } from "../src/lib/weeks/format.ts";
import { babys, readBabys } from "./lib/babys.ts";
import { blackLinkup, readBlackLinkup } from "./lib/black-linkup.ts";
import { newMemory, newPage, planImport, type Listing, type Memory, type SourceInfo } from "./lib/import-plan.ts";
import { lecturesOnTap, readLecturesOnTap } from "./lib/lectures-on-tap.ts";
import { DATA_SOURCE_ID, fetchPages, getPage, notion, requireEnv } from "./lib/notion-api.ts";
import { weekDays, windowMondays } from "./lib/notion-events.ts";
import { readRecessGrove, recessGrove } from "./lib/recess-grove.ts";
import { blockedForDays, blockedToday, finishRun, isLowCount, isPublicLog, readHistory, readMemory, saveMemory, shouldAlert, startRun, succeededToday, triggeredBy, type Run } from "./lib/run-history.ts";
import { ATTEMPTS, countByMonth, dueToday, isShortList, judge, type Gap, type Outcome, type ScheduledRun } from "./lib/run-schedule.ts";
import { readTheMoth, theMoth } from "./lib/the-moth.ts";

const today = todayInNewYork();
const windowEnd = weekDays(windowMondays(today).at(-1)!).at(-1)!;

type Read = { listings: Listing[]; checkedOn?: Map<string, string>; blockedBy?: string | null; opened?: number; gaps?: Gap[] };
type Source = { info: SourceInfo; last: string | null; enough?: number; read: (context: { memory: Memory[]; history: Run[] }) => Promise<Read> };
const SOURCES: Record<string, Source> = {
  // Its dates further out are often wrong by a year, so it stops at the end of dew's window.
  "black-linkup": { info: blackLinkup, last: windowEnd, read: async () => ({ listings: await readBlackLinkup(today, windowEnd) }) },
  "babys-all-right": { info: babys, last: null, read: ({ memory, history }) => readBabys({ memory, today, windowEnd, openPages: !blockedToday(history, today) }) },
  // `enough` is how many events next month needs before dew stops looking for it. It's about
  // half of a usual month.
  "lectures-on-tap": { info: lecturesOnTap, last: null, enough: 10, read: ({ memory }) => readLecturesOnTap({ memory, today }) },
  "the-moth": { info: theMoth, last: null, enough: 3, read: ({ memory }) => readTheMoth({ memory, today }) },
  "recess-grove": { info: recessGrove, last: null, enough: 20, read: async () => ({ listings: await readRecessGrove(today) }) },
};

const source = SOURCES[process.argv[2]];
if (!source) throw new Error(`Pass a source: ${Object.keys(SOURCES).join(", ")}`);
const { info, enough } = source;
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

// Notion adds any new option it's sent, so an area that isn't on the list goes in the page
// body instead. The list stays Kyran's to change.
async function keepKnownAreas(listings: Listing[]): Promise<string[]> {
  if (listings.every((l) => !l.neighborhood)) return [];
  const { properties } = await notion("GET", `data_sources/${DATA_SOURCE_ID}`);
  const known = new Set(properties.Neighborhood.select.options.map((o: { name: string }) => o.name));
  const unknown = new Set<string>();
  for (const l of listings) {
    if (!l.neighborhood || known.has(l.neighborhood)) continue;
    unknown.add(l.neighborhood);
    l.notes = [...l.notes, `Area: ${l.neighborhood}.`];
    l.neighborhood = null;
  }
  return [...unknown];
}

async function run(supabase: SupabaseClient, history: Run[]) {
  const memory = await readMemory(supabase, info.name);
  const { listings, checkedOn, blockedBy = null, opened, gaps = [] } = await source.read({ memory, history });
  // A monthly source can run out at the end of a month, and its reader checks the format.
  if (listings.length === 0 && !enough) throw new Error("No events were listed. The site may have changed.");
  const isLow = enough ? isShortList(new Set(listings.map((l) => l.key)), memory, gaps, history, today) : isLowCount(listings.length, history, today);
  const furthest = listings.at(-1)?.date ?? null;
  const unknownAreas = await keepKnownAreas(listings);

  // Notion rows can sit outside the dates the source lists, for example after a show moves.
  const end = [today, furthest ?? "", source.last ?? "", ...memory.map((m) => m.event_date)].sort().at(-1)!;
  const pages = await fetchPages(today, end);
  const have = new Set(pages.map((p) => p.id));
  const listed = new Set(listings.map((l) => l.key));
  for (const m of memory) {
    if (!m.notion_page_id || have.has(m.notion_page_id) || !listed.has(m.source_key)) continue;
    const page = await getPage(m.notion_page_id);
    if (page) pages.push(page);
  }

  const plan = planImport({ info, listings, memory, pages, today, last: source.last, gaps, isComplete: !isLow, checkedOn });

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
    ...(enough ? { months: countByMonth(listings.map((l) => l.date)) } : {}),
    ...(gaps.length ? { gaps } : {}),
    ...(unknownAreas.length ? { unknownAreas } : {}),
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

const isIfNeeded = process.argv.includes("--if-needed");
const scheduled: ScheduledRun | null = enough && isIfNeeded ? dueToday(history, today, enough) : null;

// The result, and whether to send an alert.
function review(outcome: Outcome, flaggedCommitments: number) {
  const trigger = triggeredBy();
  const hasFlaggedCommitment = flaggedCommitments > 0;
  if (scheduled) {
    const { alerted, ...verdict } = judge(scheduled, outcome, history, enough!);
    return { ...verdict, alerted: alerted || hasFlaggedCommitment, isStuck: false };
  }
  const isStuck = !!outcome.isBlocked && (!!enough || blockedForDays(history, today));
  const result = outcome.hasFailed ? ("failed" as const) : outcome.isLow || isStuck ? ("needs_attention" as const) : ("succeeded" as const);
  return { result, isEnough: null, alerted: shouldAlert({ result, hasFlaggedCommitment, trigger, history, today }), isStuck };
}

const monthName = (date: string) => new Date(date).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function describeAttempt(isEnough: boolean | null, found: number | null) {
  if (scheduled?.kind !== "monthly") return;
  const month = monthName(scheduled.target_month);
  const next = isEnough ? "That's enough." : scheduled.attempt < ATTEMPTS ? "It will try again tomorrow." : "That was the last try for this month.";
  say(`${month}, attempt ${scheduled.attempt} of ${ATTEMPTS}: ${found ?? "no"} events found. ${next}`);
}

if (!write) {
  const { counts, details } = await run(supabase, history);
  console.log(JSON.stringify({ ...counts, ...details }, null, 2));
  console.log("Preview only. Nothing was changed. Add --write to save.");
} else if (isIfNeeded && !enough && succeededToday(history, today)) {
  say(`${info.name}: already succeeded today, so it was skipped.`);
} else if (isIfNeeded && enough && !scheduled) {
  say(`${info.name}: not due today, so it was skipped.`);
} else {
  const id = await startRun(supabase, info.name, today, scheduled);
  try {
    const { counts, details, flaggedPages } = await run(supabase, history);
    const committed = await commitmentsAmong(supabase, flaggedPages);
    const { result, isEnough, alerted, isStuck } = review(details, committed);
    await finishRun(supabase, id, { result, alerted, ...counts, details: { ...details, ...(isEnough === null ? {} : { isEnough }), flaggedCommitments: committed } });
    say(`${info.name}: ${result.replace("_", " ")}. ${counts.found} found, ${counts.added} added, ${counts.updated} updated, ${counts.flagged} flagged.`);
    describeAttempt(isEnough, scheduled?.target_month ? (details.months?.[scheduled.target_month.slice(0, 7)] ?? 0) : null);
    if (!isPublicLog()) for (const line of [...details.added.map((a) => `Added: ${a}`), ...details.updated.map((u) => `Updated: ${u}`), ...details.flagged.map((f) => `Flagged: ${f}`), ...details.kept.map((k) => `Kept: ${k}`)]) console.log(line);
    if (details.isLow) say(enough ? "Fewer than half of the events dew expected are still listed." : "It found less than half as many events as usual.");
    if (details.isBlocked && enough) say("The site stopped serving event pages partway, so some details are missing.");
    else if (isStuck) say("Its event pages have been blocked for three days.");
    // GitHub emails when a job fails, so failing on purpose is how alerts are sent.
    if (alerted) {
      say("Something needs a look. The details are in the run history.");
      process.exitCode = 1;
    }
  } catch (error) {
    const message = (error as Error).message;
    const { alerted } = review({ hasFailed: true }, 0);
    await finishRun(supabase, id, { result: "failed", alerted, details: { error: message } });
    say(`${info.name}: failed. ${message}`);
    describeAttempt(false, null);
    if (alerted) process.exitCode = 1;
    else if (!scheduled) say("The next scheduled run will try again.");
  }
}
