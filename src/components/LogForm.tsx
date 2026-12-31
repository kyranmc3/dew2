"use client";

import Link from "next/link";
import { useId } from "react";
import {
  AGAIN, asksBad, asksGood, BAD, COMPANY, GOOD, headline, NOTE_LENGTH, OTHER_LENGTH, RATINGS, REASONS, type Attendance, type Option,
} from "@/lib/attendance/questions";
import type { NextUp } from "@/lib/attendance/queue";
import type { SaveStatus } from "./Attendance";

type Props = {
  attendance: Attendance;
  status: SaveStatus;
  celebrate: boolean;
  nextUp: NextUp | null;
  onChange: (patch: Partial<Attendance>) => void;
  onClear: () => void;
  onLeave?: () => void;
};

const Icon = ({ d }: { d: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const CHECK = "M5 13l4 4L19 7";
const PLUS = "M12 5v14M5 12h14";

const COLORS = ["#FF8A3D", "#FF4D9D", "#3DDC97", "#FFC15E"];
const PIECES = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * 2 * Math.PI, distance = 60 + (i % 4) * 26;
  return { background: COLORS[i % 4], "--x": `${Math.round(Math.cos(angle) * distance * 1.4)}px`, "--y": `${Math.round(Math.sin(angle) * distance)}px`, "--r": `${i * 47}deg` } as React.CSSProperties;
});
const Confetti = () => <span className="confetti" aria-hidden="true">{PIECES.map((style, i) => <i key={i} style={style} />)}</span>;

const Field = ({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) => (
  <div className={`field${wide ? " wide" : ""}`} role="group" aria-label={title}>
    <h3>{title}</h3>
    {children}
  </div>
);

// Pick one. Tapping it again clears it.
const Single = ({ options, value, onPick }: { options: Option[]; value: string | null; onPick: (value: string | null) => void }) => (
  <div className="seg">
    {options.map((o) => (
      <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onPick(value === o.value ? null : o.value)}>
        {o.label}
      </button>
    ))}
  </div>
);

// Pick any. Other opens a text box.
type MultipleProps = { options: Option[]; picked: string[]; other: string; neutral?: boolean; onPick: (picked: string[]) => void; onOther: (text: string) => void };
const Multiple = ({ options, picked, other, neutral, onPick, onOther }: MultipleProps) => (
  <>
    <div className={`chips${neutral ? " neutral" : ""}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="chip"
          aria-pressed={picked.includes(o.value)}
          onClick={() => onPick(picked.includes(o.value) ? picked.filter((p) => p !== o.value) : [...picked, o.value])}
        >
          {o.label}
        </button>
      ))}
    </div>
    {picked.includes("other") && (
      <input className="input" aria-label="What else?" placeholder="What else?" maxLength={OTHER_LENGTH} value={other} onChange={(e) => onOther(e.target.value)} />
    )}
  </>
);

// The optional questions. Everything saves as it's answered.
export default function LogForm({ attendance: a, status, celebrate, nextUp, onChange, onClear, onLeave }: Props) {
  const noteId = useId();
  return (
    <div className="log-form">
      <div className="log-status" aria-live="polite">
        <h3 style={{ fontSize: 26 }}>{headline(a)}</h3>
        <p className="log-saved">
          {status === "saved" ? <><Icon d={CHECK} /> Saved. Everything below is optional.</> : status === "saving" ? "Saving…" : "That didn't save. dew will keep trying while this page is open."}
        </p>
        {celebrate && <Confetti />}
      </div>
      <div className="fields">
        {a.went ? (
          <>
            <Field title="How was it?" wide>
              <div className="seg scale">
                {RATINGS.map((r) => (
                  <button key={r.value} type="button" aria-pressed={a.rating === r.value} style={{ "--fill": r.fill } as React.CSSProperties} onClick={() => onChange({ rating: a.rating === r.value ? null : r.value })}>
                    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="16" cy="16" r="14" />
                      <path d="M11 12v1M21 12v1" />
                      <path d={r.mouth} />
                    </svg>
                    {r.label}
                  </button>
                ))}
              </div>
            </Field>
            <Field title="Would you do something like this again?">
              <Single options={AGAIN} value={a.again} onPick={(again) => onChange({ again })} />
            </Field>
            <Field title="Who were you with?">
              <Single options={COMPANY} value={a.company} onPick={(company) => onChange({ company })} />
              <div className="chips">
                <button type="button" className="chip" aria-pressed={a.metSomeone} onClick={() => onChange({ metSomeone: !a.metSomeone })}>
                  <Icon d={a.metSomeone ? CHECK : PLUS} /> Met someone new
                </button>
              </div>
            </Field>
            {asksGood(a) && (
              <Field title="What made it good?" wide>
                <Multiple options={GOOD} picked={a.good} other={a.goodOther} onPick={(good) => onChange({ good })} onOther={(goodOther) => onChange({ goodOther })} />
              </Field>
            )}
            {asksBad(a) && (
              <Field title="What made it bad?" wide>
                <Multiple neutral options={BAD} picked={a.bad} other={a.badOther} onPick={(bad) => onChange({ bad })} onOther={(badOther) => onChange({ badOther })} />
              </Field>
            )}
          </>
        ) : (
          <Field title="What got in the way?" wide>
            <Multiple neutral options={REASONS} picked={a.reasons} other={a.reasonsOther} onPick={(reasons) => onChange({ reasons })} onOther={(reasonsOther) => onChange({ reasonsOther })} />
          </Field>
        )}
        <div className="field wide">
          <label htmlFor={noteId}>Add a note</label>
          <textarea className="input" id={noteId} rows={2} maxLength={NOTE_LENGTH} value={a.note} onChange={(e) => onChange({ note: e.target.value })} />
        </div>
      </div>
      {nextUp && (
        <div className="field">
          <h3>Next up</h3>
          <Link className="next-up" id="next-up" href={nextUp.href} onClick={onLeave}>
            {nextUp.img && <img className="thumb" src={nextUp.img} alt="" />}
            <div>
              <div style={{ fontWeight: 800 }}>{nextUp.title}</div>
              <div className="small muted">{nextUp.detail}</div>
            </div>
          </Link>
        </div>
      )}
      <button type="button" className="link clear-log" onClick={onClear}>Clear my answer</button>
    </div>
  );
}
