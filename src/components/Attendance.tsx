"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { loadLogs, saveLog } from "@/lib/attendance/data";
import { answerWent, sameAttendance, summary, type Attendance, type Logs } from "@/lib/attendance/questions";
import { leftToLog, nextToLog, type LogEvent, type NextUp } from "@/lib/attendance/queue";
import { createClient } from "@/lib/supabase/client";
import type { WeekEvent } from "@/lib/weeks/types";
import LogDialog from "./LogDialog";
import { Tag } from "./parts";

type Props = {
  initial: Logs;
  queue: LogEvent[]; // everything Next goes through, in the order it's listed
  nextUp?: NextUp | null;
  children: React.ReactNode;
};

const Context = createContext<{ logs: Logs; queue: LogEvent[]; open: (event: WeekEvent) => void } | null>(null);
const useAttendance = () => useContext(Context)!;

// Holds what's been logged for the page inside it, saves changes, and opens the modal.
export default function AttendanceProvider({ initial, queue, nextUp = null, children }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const [logs, setLogs] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<WeekEvent | null>(null);

  // The screen updates at once and the database catches up, one write at a time. Rapid
  // taps and typing collapse into the latest answers.
  const latest = useRef(initial);
  const persisted = useRef(initial);
  const writing = useRef<Promise<void> | null>(null);

  const unsaved = useCallback(
    () => Object.keys({ ...persisted.current, ...latest.current }).find((id) => !sameAttendance(latest.current[id], persisted.current[id])),
    [],
  );

  const flush = useCallback(() => {
    writing.current ??= (async () => {
      try {
        for (let id = unsaved(); id; id = unsaved()) {
          const target = latest.current[id];
          await saveLog(supabase, id, target);
          persisted.current = withLog(persisted.current, id, target);
          setSaved(persisted.current);
        }
        setFailed(false);
      } catch (error) {
        console.error(error);
        setFailed(true);
      }
    })().finally(() => {
      writing.current = null;
    });
    return writing.current;
  }, [supabase, unsaved]);

  const change = useCallback(
    (id: string, update: (a: Attendance | undefined) => Attendance | undefined) => {
      latest.current = withLog(latest.current, id, update(latest.current[id]));
      setLogs(latest.current);
      flush();
    },
    [flush],
  );

  useEffect(() => {
    if (!failed) return;
    const retry = setTimeout(flush, 5000);
    return () => clearTimeout(retry);
  }, [failed, flush]);

  // Picks up changes from another device, and replaces what the router may have cached
  // when this page was reached with the back button.
  const asks = queue.length > 0;
  useEffect(() => {
    if (!asks) return;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || unsaved() || writing.current) return;
      const before = latest.current;
      try {
        const fresh = await loadLogs(supabase);
        if (latest.current !== before || writing.current) return;
        latest.current = fresh;
        persisted.current = fresh;
        setLogs(fresh);
        setSaved(fresh);
      } catch (error) {
        console.error(error);
      }
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [asks, supabase, unsaved]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const value = useMemo(() => ({ logs, queue, open: setOpened }), [logs, queue]);
  const isThisWeek = (event: WeekEvent) => queue.some((q) => q.event.id === event.id && !q.past);
  return (
    <Context value={value}>
      {children}
      {opened && (
        <LogDialog
          first={opened}
          logs={logs}
          saved={saved}
          failed={failed}
          next={(id) => nextToLog(queue, logs, id)}
          nextUp={(event) => (isThisWeek(event) ? nextUp : null)}
          onAnswer={(id, went) => change(id, (a) => answerWent(a, went))}
          onChange={(id, patch) => change(id, (a) => a && { ...a, ...patch })}
          onClear={(id) => change(id, () => undefined)}
          onClose={() => {
            setOpened(null);
            // The button may have been replaced by the result, so the browser can't find its way back.
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-log="${CSS.escape(opened.id)}"]`)?.focus({ preventScroll: true }));
          }}
        />
      )}
      {failed && (
        <div className="fail" role="status">
          Your last change didn&apos;t save. It will keep trying while this page is open.
        </div>
      )}
    </Context>
  );
}

function withLog(logs: Logs, id: string, attendance: Attendance | undefined): Logs {
  const next = { ...logs };
  if (attendance) next[id] = attendance;
  else delete next[id];
  return next;
}

const Pencil = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" />
  </svg>
);

const ResultTag = ({ went, large }: { went: boolean; large?: boolean }) =>
  went ? <Tag kind="went" large={large}>✓ Went</Tag> : <Tag kind="notbooked" large={large}>Didn&apos;t make it</Tag>;

const AskButton = ({ event }: { event: WeekEvent }) => {
  const { open } = useAttendance();
  return (
    <button type="button" className="btn log-btn" data-log={event.id} aria-label={`Did you go to ${event.name}?`} onClick={() => open(event)}>
      Did you go?
    </button>
  );
};

// The one place in a list to log an event: a button, then its result, which reopens the answers.
export function LogControl({ event }: { event: WeekEvent }) {
  const { logs, open } = useAttendance();
  const log = logs[event.id];
  if (!log) return <AskButton event={event} />;
  return (
    <button type="button" className="result" data-log={event.id} aria-label={`${log.went ? "Went" : "Didn't make it"}: ${event.name}. Edit`} onClick={() => open(event)}>
      <ResultTag went={log.went} />
      <Pencil />
    </button>
  );
}

// On a plan card, the result takes the place of the booking status.
export function PlanStatus({ event, children }: { event: WeekEvent; children: React.ReactNode }) {
  const log = useAttendance().logs[event.id];
  return log ? <ResultTag went={log.went} large /> : children;
}

export function PlanLog({ event }: { event: WeekEvent }) {
  const { logs, open } = useAttendance();
  const log = logs[event.id];
  if (!log) return <AskButton event={event} />;
  const line = summary(log);
  return (
    <>
      {line && <div className="log-summary">{line}</div>}
      <button type="button" className="link edit-log" data-log={event.id} aria-label={`Edit your answers for ${event.name}`} onClick={() => open(event)}>
        Edit
      </button>
    </>
  );
}

const eventsToLog = (left: number) => `${left} event${left === 1 ? "" : "s"} to log`;

export function ToLogLink() {
  const { logs, queue } = useAttendance();
  const left = leftToLog(queue, logs);
  return left ? <Link className="link" id="to-log" href="/past-weeks">{eventsToLog(left)}</Link> : null;
}

export function ToLogCount() {
  const { logs, queue } = useAttendance();
  if (!queue.length) return null;
  const left = leftToLog(queue, logs);
  return <p className="muted" id="to-log" aria-live="polite">{left ? eventsToLog(left) : "You're all caught up!"}</p>;
}
