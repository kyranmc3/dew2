"use client";

import Link from "next/link";
import { useState } from "react";
import type { NextUp } from "@/lib/attendance/queue";
import { shortDate, timeText } from "@/lib/weeks/format";
import type { WeekEvent } from "@/lib/weeks/types";
import { useAttendance } from "./Attendance";
import GoButtons from "./GoButtons";
import LogForm from "./LogForm";
import { Poster } from "./parts";

// One event on a page of its own, with the same questions as the modal. The email opens it.
export default function LogPage({ event, nextUp }: { event: WeekEvent; nextUp: NextUp | null }) {
  const { logs, saveStatus, linked, answer, update, clear } = useAttendance();
  const log = logs[event.id];
  // Arriving from "I went" celebrates too, until something else is tapped.
  const [justWent, setJustWent] = useState<boolean | null>(null);
  const celebrate = justWent ?? (linked === "saved" && !!log?.went);
  const went = log ? log.went : typeof linked === "boolean" ? linked : undefined;
  return (
    <div className="wrap page log-page">
      <Link className="link" href="/">← All weeks</Link>
      <Poster event={event} alt="" className="log-img" />
      <div>
        <h1 style={{ fontSize: 26 }}>{event.name}</h1>
        <p className="muted" style={{ marginTop: 4 }}>
          {shortDate(event.date)}, {timeText(event)}
          {event.place && ` · ${event.place}`}
        </p>
      </div>
      <section className="section">
        <h2 style={{ fontSize: 20 }}>Did you go?</h2>
        <GoButtons
          name={event.name}
          went={went}
          onAnswer={(next) => {
            setJustWent(next && !log?.went);
            answer(event.id, next);
          }}
        />
        {!log && typeof linked === "boolean" && <p className="log-saved" role="status">Saving…</p>}
      </section>
      {log && (
        <div className="log-panel">
          <LogForm
            attendance={log}
            status={saveStatus(event.id)}
            celebrate={celebrate}
            nextUp={log.went ? null : nextUp}
            onChange={(patch) => {
              setJustWent(false);
              update(event.id, patch);
            }}
            onClear={() => {
              setJustWent(false);
              clear(event.id);
            }}
          />
          <Link className="save log-done" id="log-done" href="/">Done</Link>
        </div>
      )}
    </div>
  );
}
