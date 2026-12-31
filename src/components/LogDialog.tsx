"use client";

import { useEffect, useRef, useState } from "react";
import type { Attendance } from "@/lib/attendance/questions";
import type { NextUp } from "@/lib/attendance/queue";
import { shortDate, timeText } from "@/lib/weeks/format";
import type { WeekEvent } from "@/lib/weeks/types";
import { useAttendance } from "./Attendance";
import GoButtons from "./GoButtons";
import LogForm from "./LogForm";
import { Poster } from "./parts";

type Props = {
  first: WeekEvent;
  next: (id: string) => WeekEvent | null;
  nextUp: (event: WeekEvent) => NextUp | null;
  onClose: () => void;
};

type Pane = { key: number; event: WeekEvent; step: "ask" | "form" };
// The pane sliding away keeps the answers it had, because clearing them removes them.
type Leaving = Pane & { log: Attendance | undefined };

const Icon = ({ d }: { d: string }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

// Two steps in a window that never changes size: "Did you go?", then the optional questions.
// It's only rendered while open.
export default function LogDialog({ first, next, nextUp, onClose }: Props) {
  const { logs, saveStatus, answer: saveAnswer, update, clear } = useAttendance();
  const ref = useRef<HTMLDialogElement>(null);
  const [pane, setPane] = useState<Pane>({ key: 0, event: first, step: logs[first.id] ? "form" : "ask" });
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [forward, setForward] = useState(true);
  const [justWent, setJustWent] = useState(false);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>(".pane:not([inert]) .log-title")?.focus({ preventScroll: true });
  }, [pane.key]);

  const close = () => ref.current?.close();
  const slide = (event: WeekEvent, step: Pane["step"], ahead: boolean) => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setLeaving(still ? null : { ...pane, log: logs[pane.event.id] });
    setForward(ahead);
    setPane({ key: pane.key + 1, event, step });
  };

  const { event } = pane;
  const log = logs[event.id];
  const answer = (went: boolean) => {
    setJustWent(went && !log?.went);
    saveAnswer(event.id, went);
    slide(event, "form", true);
  };

  const when = (e: WeekEvent) => `${shortDate(e.date)}, ${timeText(e)}`;
  const closeButton = (
    <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
      <Icon d="M6 6l12 12M18 6L6 18" />
    </button>
  );

  const askStep = (e: WeekEvent, a: Attendance | undefined, current: boolean) => (
    <div className="ask-step">
      <div className="ask-top">
        <h2 style={{ fontSize: 28 }}>Did you go?</h2>
        {closeButton}
      </div>
      <Poster event={e} alt="" className="ask-img" />
      <div>
        <h3 className="log-title ask-name" id={current ? "log-title" : undefined} tabIndex={-1}>{e.name}</h3>
        <p className="small muted">
          {when(e)}
          {e.place && <><br />{e.place}</>}
        </p>
      </div>
      <GoButtons name={e.name} went={a?.went} onAnswer={answer} />
    </div>
  );

  const formStep = (e: WeekEvent, a: Attendance, current: boolean) => {
    const following = next(e.id);
    return (
      <>
        <div className="log-head">
          <button type="button" className="icon-btn" aria-label="Back to Did you go?" onClick={() => { setJustWent(false); slide(e, "ask", false); }}>
            <Icon d="M15 5l-7 7 7 7" />
          </button>
          <div>
            <h2 className="log-title" id={current ? "log-title" : undefined} tabIndex={-1}>{e.name}</h2>
            <div className="small muted">{when(e)}</div>
          </div>
          {closeButton}
        </div>
        <div className="log-body">
          <LogForm
            attendance={a}
            status={saveStatus(e.id)}
            celebrate={current && justWent}
            nextUp={a.went ? null : nextUp(e)}
            onChange={(patch) => { setJustWent(false); update(e.id, patch); }}
            onClear={() => { setJustWent(false); slide(e, "ask", false); clear(e.id); }}
            onLeave={close}
          />
        </div>
        <div className="log-foot">
          <button type="button" className={following ? "btn" : "save"} onClick={close}>Done</button>
          {following && (
            <button type="button" className="save" id="log-next" onClick={() => { setJustWent(false); slide(following, "ask", true); }}>
              Next: {following.name}
            </button>
          )}
        </div>
      </>
    );
  };

  const show = (p: Pane, a: Attendance | undefined, current: boolean) => (p.step === "form" && a ? formStep(p.event, a, current) : askStep(p.event, a, current));
  return (
    <dialog
      ref={ref}
      id="log-dialog"
      className="log-dialog"
      aria-labelledby="log-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      {leaving && (
        <div className={`pane ${forward ? "out-left" : "out-right"}`} key={leaving.key} inert onAnimationEnd={(e) => { if (e.target === e.currentTarget) setLeaving(null); }}>
          {show(leaving, leaving.log, false)}
        </div>
      )}
      <div className={`pane${pane.key === 0 ? "" : forward ? " in-right" : " in-left"}`} key={pane.key}>
        {show(pane, log, true)}
      </div>
    </dialog>
  );
}
