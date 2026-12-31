import Link from "next/link";
import { passedPlan } from "@/lib/attendance/queue";
import { priceText, relativeWeek, shortDate, timeText, weekLabel, weekRange } from "@/lib/weeks/format";
import { bookingLine, countable, isDecided, planIds, toReview, weekStatus } from "@/lib/weeks/state";
import type { WeekEvent, WeekInfo, WeekState } from "@/lib/weeks/types";
import { LogControl } from "./Attendance";
import { BookingTag, Poster, Tag } from "./parts";

type Props = { week: WeekInfo; events: WeekEvent[]; state: WeekState; today: string };

export default function WeekRow({ week, events, state, today }: Props) {
  // Custom days can leave a week empty, and it has to open so they can be changed back.
  const status = weekStatus(week.start, today, week.isReady && (events.length > 0 || !!state.customDays), state);
  const rowId = `week-${week.start}`;
  const href = `/weeks/${week.start}`;
  // Once a committed day is over, the row lists every commitment, each with its own control.
  const toAsk = passedPlan(events, state, today);
  const label = weekLabel(week.start);
  const title = (
    <div className="c-week">
      <div className="heading" style={{ fontSize: 19 }}>{toAsk.length ? <Link className="week-link" href={href}>{label}</Link> : label}</div>
      {status !== "past" && <div className="muted" style={{ fontSize: 13 }}>{relativeWeek(week.start, today)}</div>}
      <div className="muted" style={{ fontSize: 13 }}>{weekRange(week.start)}</div>
    </div>
  );

  if (status === "notReady") {
    return (
      <div className="row muted" id={rowId}>
        {title}
        <div className="c-status" style={{ fontSize: 13 }}>Not ready</div>
        <div className="c-plan">Options are still being gathered</div>
      </div>
    );
  }

  if (state.skipped) {
    return (
      <Link className="row" id={rowId} href={href}>
        {title}
        <div className="c-status"><Tag kind="soft">Skipped</Tag></div>
        <div className="c-plan muted">{status === "past" ? "You skipped this week" : "You're skipping this week"}</div>
      </Link>
    );
  }

  const waiting = status === "decided" ? toReview(events, state, today).length : 0;
  const toReviewLine = `${waiting} option${waiting === 1 ? "" : "s"} to review`;
  if (toAsk.length) {
    return (
      <div className="row logs" id={rowId}>
        {title}
        {status !== "past" && <div className="c-status"><Tag kind={isDecided(state) ? "going" : "soft"}>{isDecided(state) ? "Decided" : "To review"}</Tag></div>}
        <div className="c-events">
          {events.filter((e) => state.plan[e.id]).map((e) => (
            <div className="c-event" key={e.id}>
              <div className="c-plan">
                <Poster event={e} alt="" className="thumb" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800 }}>{e.name}</div>
                  <div className="small muted">{shortDate(e.date)}, {timeText(e)}</div>
                </div>
              </div>
              <div className="c-next">{toAsk.includes(e) ? <LogControl event={e} /> : <BookingTag booking={state.plan[e.id].booking} />}</div>
            </div>
          ))}
          {waiting > 0 && <div className="to-review" style={{ fontWeight: 800 }}>{toReviewLine}</div>}
          {status === "review" && <div className="to-review" style={{ fontWeight: 800 }}>Continue review →</div>}
        </div>
      </div>
    );
  }

  if (isDecided(state)) {
    const plan = planIds(state);
    const first = events.find((e) => e.id === plan[0])!;
    const others = plan.length - 1;
    return (
      <Link className="row" id={rowId} href={href}>
        {title}
        <div className="c-status"><Tag kind="going">Decided</Tag></div>
        <div className="c-plan">
          <Poster event={first} alt="" className="thumb" />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800 }}>
              {first.name}
              {others > 0 && <span className="others"> (+{others} other{others === 1 ? "" : "s"})</span>}
            </div>
            <div className="small muted">
              {shortDate(first.date)}, {first.start ?? "Time not listed"} · {priceText(first.price)}
            </div>
          </div>
        </div>
        <div className="c-next" style={{ fontWeight: 800 }}>
          {bookingLine(state)}
          {waiting > 0 && (
            <span className="to-review"> · {toReviewLine}</span>
          )}
        </div>
      </Link>
    );
  }

  const answered = Object.keys(state.answers).length;
  if (status === "past") {
    return (
      <Link className="row" id={rowId} href={href}>
        {title}
        <div className="c-status"><Tag kind="soft">No plan</Tag></div>
        <div className="c-plan muted">{answered} of {events.length} answered</div>
      </Link>
    );
  }
  const total = countable(events, state, today).length;
  return (
    <Link className="row review" id={rowId} href={href}>
      {title}
      <div className="c-status"><Tag kind="soft">To review</Tag></div>
      <div className="c-plan" style={{ fontWeight: 800 }}>
        {!events.length ? "Nothing is listed on these days" : answered ? `${answered} of ${total} answered` : `${total} option${total === 1 ? "" : "s"} to go through`}
      </div>
      <div className="c-next" style={{ fontWeight: 800, color: "var(--accent)" }}>
        {!events.length ? "Open week →" : answered ? "Continue review →" : "Start review →"}
      </div>
    </Link>
  );
}
