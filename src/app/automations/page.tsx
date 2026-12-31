import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Tag } from "@/components/parts";
import { isAdmin, loadFlaggedEvents, loadHistories, type FlaggedEvent } from "@/lib/automations/data";
import { mondayOf } from "@/lib/automations/schedule";
import { changeLists, currentStatus, describeRun, headline, lastSuccess, needsALook, nextRun, runKind, runStatus, whenText, type FullRun, type Status } from "@/lib/automations/status";
import { createClient } from "@/lib/supabase/server";
import { shortDate, todayInNewYork } from "@/lib/weeks/format";

// The title is only set for admins, so nobody else learns the page exists.
export async function generateMetadata(): Promise<Metadata> {
  return (await isAdmin(await createClient())) ? { title: "Automations · dew" } : {};
}

const RUNS_SHOWN = 10;

const StatusTag = ({ status }: { status: Status }) => <Tag kind={needsALook(status) ? "sold" : status === "Worked" ? "going" : "soft"}>{status}</Tag>;

function RunItem({ run, today, now }: { run: FullRun; today: string; now: Date }) {
  const changes = changeLists(run);
  const heading = (
    <>
      <span className="run-when">{whenText(run, today)}</span> <StatusTag status={runStatus(run, now)} />
      <span className="run-line muted">
        {runKind(run)}. {describeRun(run, now)}
      </span>
    </>
  );
  if (!changes.length && !run.details.error) return <li className="run"><div className="run-head">{heading}</div></li>;
  return (
    <li className="run">
      <details>
        <summary className="run-head">{heading}</summary>
        <div className="run-changes">
          {run.details.error && <p className="run-error">{run.details.error}</p>}
          {changes.map(({ label, lines }) => (
            <div key={label}>
              <div style={{ fontWeight: 700 }}>{label}</div>
              <ul>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
            </div>
          ))}
        </div>
      </details>
    </li>
  );
}

function Automation({ source, history, status, today, now }: { source: string; history: FullRun[]; status: Status; today: string; now: Date }) {
  const latest = history[0];
  const hasProblem = latest && runStatus(latest, now) !== "Worked" && runStatus(latest, now) !== "Running";
  const success = hasProblem ? lastSuccess(history, now) : undefined;
  return (
    <article className="automation" aria-label={source}>
      <div className="head">
        <h2 style={{ fontSize: 19 }}>{source}</h2>
        <StatusTag status={status} />
      </div>
      {latest && (
        <p>
          {status === "Late" && "Last run: "}
          {whenText(latest, today)}. {describeRun(latest, now)}
        </p>
      )}
      {hasProblem && <p>Last success: {success ? whenText(success, today) : "none in its recent runs"}</p>}
      <p className="muted">Next: {nextRun(source, history, today)}</p>
      {latest && (
        <details className="runs">
          <summary>Recent runs</summary>
          <ol>
            {history.slice(0, RUNS_SHOWN).map((run) => (
              <RunItem key={run.id} run={run} today={today} now={now} />
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

const REASONS: Record<FlaggedEvent["flag"], string> = { missing: "No longer listed by", postponed: "Postponed by", cancelled: "Cancelled by" };

export default async function AutomationsPage() {
  const supabase = await createClient();
  if (!(await isAdmin(supabase))) notFound();

  const today = todayInNewYork();
  const [histories, flagged] = await Promise.all([loadHistories(supabase), loadFlaggedEvents(supabase, today)]);
  const now = new Date();
  const automations = histories.map(({ source, history }) => ({ source, history, status: currentStatus(source, history, today, now) }));

  return (
    <div className="wrap page" style={{ gap: 26 }}>
      <Link className="link" href="/">← All weeks</Link>
      <div>
        <h1 className="page-title" style={{ fontSize: 40 }}>Automations</h1>
        <p id="automations-headline">{headline(automations.map((a) => a.status))}</p>
      </div>
      <div className="weeks" id="automations">
        {automations.map((a) => (
          <Automation key={a.source} {...a} today={today} now={now} />
        ))}
      </div>
      {flagged.length > 0 && (
        <section className="section" id="events-to-check">
          <h2 style={{ fontSize: 24 }}>Events to check ({flagged.length})</h2>
          <ul className="weeks flagged">
            {flagged.map((e) => (
              <li key={e.id} className="automation">
                <div style={{ fontWeight: 800 }}>
                  {e.name}, {shortDate(e.date)}
                </div>
                <p>
                  {REASONS[e.flag]} {e.source}.{e.isCommitted && " It's in your plan."}
                </p>
                <div className="flagged-links">
                  <Link className="link" href={`/weeks/${mondayOf(e.date)}`}>See the week</Link>
                  <ExternalLink href={`https://www.notion.so/${e.id}`}>Open in Notion</ExternalLink>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
