"use client";

import { useEffect, useRef, useState } from "react";
import { weekDates } from "@/lib/weeks/days";
import { dayLabel, weekLabel } from "@/lib/weeks/format";
import { hasPassed, isDecided } from "@/lib/weeks/state";
import type { WeekEvent, WeekInfo, WeekState } from "@/lib/weeks/types";
import DayPills from "./DayPills";

type Props = {
  week: WeekInfo;
  allEvents: WeekEvent[]; // every day of the week, including days that are hidden
  pickedDays: string[];
  state: WeekState;
  today: string;
  onSave: (days: string[] | null) => void;
  onClose: () => void;
};

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

// Picks the days for one week. It's only rendered while open, so it always starts from
// the days in use.
export default function DaysDialog({ week, allEvents, pickedDays, state, today, onSave, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [days, setDays] = useState(pickedDays);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  const dates = weekDates(week.start);
  const countOn = (date: string) => allEvents.filter((e) => e.date === date).length;
  const upcoming = days.filter((d) => !hasPassed(d, today));
  const total = days.reduce((sum, d) => sum + countOn(d), 0);
  // A saved plan keeps showing any day it has a commitment on.
  const staying = isDecided(state)
    ? dates.filter((d) => !hasPassed(d, today) && !days.includes(d) && allEvents.some((e) => e.date === d && state.plan[e.id])).map((d) => dayLabel(d).split(",")[0])
    : [];

  const toggle = (n: number) => {
    const date = dates.find((d) => weekday(d) === n)!;
    if (upcoming.length === 1 && upcoming[0] === date) {
      setMessage("Keep at least one day.");
      return;
    }
    setMessage(null);
    setDays(days.includes(date) ? days.filter((d) => d !== date) : [...days, date].sort());
  };

  const close = () => ref.current?.close();
  const save = () => {
    if (days.join() !== pickedDays.join()) onSave(days);
    close();
  };

  return (
    <dialog
      ref={ref}
      id="week-days"
      className="days-dialog"
      aria-labelledby="week-days-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <div className="dialog-in">
        <h2 id="week-days-title" style={{ fontSize: 22 }}>Days for this week</h2>
        <p className="small muted">Only the {weekLabel(week.start).replace("Week", "week")} will change.</p>
        <DayPills
          selected={days.map(weekday)}
          onToggle={toggle}
          counts={Object.fromEntries(dates.map((d) => [weekday(d), countOn(d)]))}
          disabled={dates.filter((d) => hasPassed(d, today)).map(weekday)}
        />
        <p className="small" id="week-days-total" aria-live="polite" style={{ fontWeight: 800 }}>
          {message ?? `${total} event${total === 1 ? "" : "s"} on these days`}
        </p>
        {staying.length > 0 && (
          <p className="small" id="week-days-staying">
            What you committed to on {staying.join(" and ")} will stay on your plan.
          </p>
        )}
        <div className="dialog-btns">
          {state.customDays && (
            <button
              type="button"
              className="link small"
              id="use-default-days"
              onClick={() => {
                onSave(null);
                close();
              }}
            >
              Use my default days
            </button>
          )}
          <button type="button" className="btn" id="week-days-cancel" onClick={close}>
            Cancel
          </button>
          <button type="button" className="save" id="week-days-save" disabled={!upcoming.length} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </dialog>
  );
}
