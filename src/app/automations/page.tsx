import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Tag } from "@/components/parts";
import { ScrollTable } from "@/components/ScrollTable";
import { isAdmin, loadAutomations, loadFlaggedEvents, type FlaggedEvent } from "@/lib/automations/data";
import { mondayOf } from "@/lib/automations/schedule";
import { summarize, type Status } from "@/lib/automations/status";
import { createClient } from "@/lib/supabase/server";
import { shortDate, todayInNewYork } from "@/lib/weeks/format";

// The title is only set for admins, so nobody else learns the page exists.
export async function generateMetadata(): Promise<Metadata> {
  return (await isAdmin(await createClient())) ? { title: "Automations · dew" } : {};
}

const KINDS: Record<Status, string> = { Success: "going", Failed: "failed", "Sync in Progress": "progress", Warning: "waitlist", Missed: "missed" };
const COLUMNS = ["Source", "Status", "Last Run", "Result", "Last Updates", "Next Run"];

// The roles are written out because phones show each row as a block, which would otherwise
// stop screen readers from treating this as a table.
function Row({ row }: { row: ReturnType<typeof summarize> }) {
  return (
    <tr role="row">
      <th role="rowheader" scope="row">{row.source}</th>
      <td role="cell">{row.status && <Tag kind={KINDS[row.status]}>{row.status}</Tag>}</td>
      <td role="cell">{row.lastRun}</td>
      <td role="cell">
        {row.result}
        {row.lastSuccess && <span className="more">Last success: {row.lastSuccess}</span>}
      </td>
      <td role="cell" data-label="Last updates">
        {row.updates ? row.updates.what : "None yet"}
        {row.updates && <span className="more">{row.updates.when}</span>}
      </td>
      <td role="cell" data-label="Next">
        {row.next.type}
        <span className="more">{row.next.when}</span>
      </td>
    </tr>
  );
}

const REASONS: Record<FlaggedEvent["flag"], string> = { missing: "No longer listed by", postponed: "Postponed by", cancelled: "Cancelled by" };

export default async function AutomationsPage() {
  const supabase = await createClient();
  if (!(await isAdmin(supabase))) notFound();

  const today = todayInNewYork();
  const [automations, flagged] = await Promise.all([loadAutomations(supabase), loadFlaggedEvents(supabase, today)]);
  const now = new Date();

  return (
    <div className="wrap page" style={{ gap: 26 }}>
      <Link className="link" href="/">← All weeks</Link>
      <h1 className="page-title" style={{ fontSize: 40 }}>Automations</h1>
      {flagged.length > 0 && (
        <section className="section" id="events-to-check">
          <h2 style={{ fontSize: 24 }}>Events to check ({flagged.length})</h2>
          <ul className="weeks flagged">
            {flagged.map((e) => (
              <li key={e.id}>
                <div>
                  <div style={{ fontWeight: 800 }}>
                    {e.name}, {shortDate(e.date)}
                  </div>
                  <p>
                    {REASONS[e.flag]} {e.source}.{e.isCommitted && " It's in your plan."}
                  </p>
                </div>
                <div className="flagged-links">
                  <Link className="link" href={`/weeks/${mondayOf(e.date)}`}>See the week</Link>
                  <ExternalLink href={`https://www.notion.so/${e.id}`}>Open in Notion</ExternalLink>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="weeks" id="automations">
        <ScrollTable label="Automations">
          <table className="automations" role="table">
            <thead role="rowgroup">
              <tr role="row">
                {COLUMNS.map((name) => (
                  <th key={name} role="columnheader" scope="col">{name}</th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {automations.map((a) => (
                <Row key={a.source} row={summarize(a, today, now)} />
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </div>
    </div>
  );
}
