import type { SupabaseClient } from "@supabase/supabase-js";
import { AUTOMATIONS } from "./schedule.ts";
import type { Automation, FullRun } from "./status.ts";

const check = <T,>(result: { data: T | null; error: { message: string } | null }): T => {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
};

export async function isAdmin(supabase: SupabaseClient): Promise<boolean> {
  return check(await supabase.from("admins").select("user_id")).length > 0;
}

// As many runs as the daily job reads, so both work out the same next run.
const RUNS = 30;

export async function loadAutomations(supabase: SupabaseClient): Promise<Automation[]> {
  return Promise.all(
    AUTOMATIONS.map(async (source) => {
      const runs = () => supabase.from("import_runs").select("*").eq("source", source);
      const newest = { ascending: false };
      // The last update and last success can be older than the runs above, so each is looked up.
      // A monthly attempt that found too little isn't a success, which matches runStatus.
      const [history, updates, successes] = await Promise.all([
        runs().order("started_at", newest).limit(RUNS),
        runs().or("added.gt.0,updated.gt.0,details->removed->>0.not.is.null").order("started_at", newest).limit(1),
        runs().eq("result", "succeeded").or("kind.is.null,kind.neq.monthly,details->>isEnough.is.null,details->>isEnough.neq.false").order("started_at", newest).limit(1),
      ]);
      return { source, history: check(history) as FullRun[], lastUpdate: (check(updates) as FullRun[])[0] ?? null, lastSuccess: (check(successes) as FullRun[])[0] ?? null };
    }),
  );
}

export type FlaggedEvent = { id: string; name: string; date: string; source: string; flag: "missing" | "postponed" | "cancelled"; isCommitted: boolean };

// Upcoming events that a source dropped, postponed or cancelled, and that are still in dew.
export async function loadFlaggedEvents(supabase: SupabaseClient, today: string): Promise<FlaggedEvent[]> {
  const flagged = check(await supabase.from("source_events").select("source, flag, notion_page_id").not("flag", "is", null).not("notion_page_id", "is", null).gte("event_date", today)) as { source: string; flag: FlaggedEvent["flag"]; notion_page_id: string }[];
  if (flagged.length === 0) return [];
  const bySource = new Map(flagged.map((f) => [f.notion_page_id.replaceAll("-", ""), f]));
  const ids = [...bySource.keys()];
  const [events, plan] = await Promise.all([
    supabase.from("events").select("id, name, event_date").in("id", ids).eq("is_active", true).gte("event_date", today).order("event_date"),
    supabase.from("plan_entries").select("event_id").in("event_id", ids),
  ]);
  const committed = new Set((check(plan) as { event_id: string }[]).map((p) => p.event_id));
  return (check(events) as { id: string; name: string; event_date: string }[]).map((e) => {
    const { source, flag } = bySource.get(e.id)!;
    return { id: e.id, name: e.name, date: e.event_date, source, flag, isCommitted: committed.has(e.id) };
  });
}
