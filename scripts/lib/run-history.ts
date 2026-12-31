// Records each run, and decides whether it went well and whether Kyran should hear about it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Memory } from "./import-plan.ts";
import type { ScheduledRun } from "./run-schedule.ts";

export type Result = "succeeded" | "needs_attention" | "failed";
export type Run = {
  id: number;
  source: string;
  run_date: string;
  started_at: string;
  finished_at: string | null;
  result: Result | null; // null if it stopped before finishing
  found: number | null;
  alerted: boolean;
  kind: "monthly" | "weekly" | null; // null for daily runs and runs started by hand
  target_month: string | null;
  attempt: number | null;
  details: { isLow?: boolean; isBlocked?: boolean; months?: Record<string, number> };
};

const daysBefore = (date: string, days: number) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);

// Fewer than half of the last good run. After a week of low counts there's no recent good
// run to compare with, so a real drop is accepted instead of raising alerts forever.
export function isLowCount(found: number, history: Run[], today: string): boolean {
  const good = history.find((r) => r.found !== null && r.run_date >= daysBefore(today, 7) && (r.result === "succeeded" || (r.result === "needs_attention" && !r.details.isLow)));
  return !!good && found < good.found! / 2;
}

const wasBlocked = (history: Run[], date: string) => history.some((r) => r.run_date === date && r.details.isBlocked);
export const blockedToday = (history: Run[], today: string) => wasBlocked(history, today);
export const blockedForDays = (history: Run[], today: string) => wasBlocked(history, daysBefore(today, 1)) && wasBlocked(history, daysBefore(today, 2));

// History is newest first and doesn't include the run being decided.
export function shouldAlert({ result, hasFlaggedCommitment, trigger, history, today }: { result: Result; hasFlaggedCommitment: boolean; trigger: "schedule" | "manual"; history: Run[]; today: string }): boolean {
  if (hasFlaggedCommitment) return true;
  if (result === "succeeded" || (trigger === "schedule" && history.some((r) => r.run_date === today && r.alerted))) return false;
  if (result === "needs_attention" || trigger === "manual") return true;
  // One failure can be a blip, so wait for the next try before sending an email.
  return history.length > 0 && (history[0].result === "failed" || history[0].result === null);
}

export const succeededToday = (history: Run[], today: string) => history.some((r) => r.run_date === today && r.result === "succeeded");

export const triggeredBy = () => (process.env.GITHUB_EVENT_NAME === "schedule" ? "schedule" : "manual") as "schedule" | "manual";

export async function readHistory(supabase: SupabaseClient, source: string): Promise<Run[]> {
  const { data, error } = await supabase
    .from("import_runs")
    .select("id, source, run_date, started_at, finished_at, result, found, alerted, kind, target_month, attempt, details")
    .eq("source", source)
    .order("started_at", { ascending: false })
    .limit(30);
  if (error) throw new Error(`Run history couldn't be read: ${error.message}`);
  return data as Run[];
}

export async function startRun(supabase: SupabaseClient, source: string, today: string, scheduled: ScheduledRun | null = null): Promise<number> {
  const { data, error } = await supabase.from("import_runs").insert({ source, trigger: triggeredBy(), run_date: today, ...scheduled }).select("id").single();
  if (error) throw new Error(`The run couldn't be recorded: ${error.message}`);
  return data.id;
}

export type Finish = { result: Result; alerted: boolean; found?: number; added?: number; updated?: number; flagged?: number; furthest_date?: string | null; details: Record<string, unknown> };
export async function finishRun(supabase: SupabaseClient, id: number, finish: Finish) {
  const { error } = await supabase.from("import_runs").update({ ...finish, finished_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`The run's result couldn't be recorded: ${error.message}`);
}

export async function readMemory(supabase: SupabaseClient, source: string): Promise<Memory[]> {
  const memory: Memory[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("source_events")
      .select("id, source_key, notion_page_id, event_date, last_seen, missed_runs, flag, page_checked_on")
      .eq("source", source)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`Source details couldn't be read: ${error.message}`);
    memory.push(...(data as Memory[]));
    if (data.length < 1000) return memory;
  }
}

export async function saveMemory(supabase: SupabaseClient, source: string, memory: Memory[]) {
  const now = new Date().toISOString();
  const row = (m: Memory) => ({
    source,
    source_key: m.source_key,
    notion_page_id: m.notion_page_id,
    event_date: m.event_date,
    last_seen: m.last_seen,
    missed_runs: m.missed_runs,
    flag: m.flag,
    page_checked_on: m.page_checked_on,
  });
  const seenNow = { last_seen_at: now };
  const fail = (error: { message: string } | null) => {
    if (error) throw new Error(`Source details couldn't be saved: ${error.message}`);
  };
  // Known events are saved by id, because their key can change when they're renamed.
  const known = memory.filter((m) => m.id);
  for (let i = 0; i < known.length; i += 10) {
    const results = await Promise.all(known.slice(i, i + 10).map((m) => supabase.from("source_events").update({ ...row(m), ...(m.missed_runs === 0 ? seenNow : {}) }).eq("id", m.id!)));
    results.forEach((r) => fail(r.error));
  }
  const fresh = memory.filter((m) => !m.id);
  // Rows saved together need the same columns, because a missing one is saved as null.
  for (let i = 0; i < fresh.length; i += 200) fail((await supabase.from("source_events").upsert(fresh.slice(i, i + 200).map((m) => ({ ...row(m), ...seenNow })), { onConflict: "source,source_key" })).error);
}

// This repo's run logs are public, so on GitHub they only get counts. The names go in the
// private run history.
export const isPublicLog = () => process.env.GITHUB_ACTIONS === "true";
