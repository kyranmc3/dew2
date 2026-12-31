// The "Did you go?" questions. The values are what's saved, and the labels are what's shown.
export const RATINGS = [
  { value: 5, label: "Loved it", fill: "#3DDC97", mouth: "M9 17q7 10 14 0z" },
  { value: 4, label: "Liked it", fill: "#A5E8B4", mouth: "M10 19q6 5 12 0" },
  { value: 3, label: "It was okay", fill: "#FFD98F", mouth: "M10 20h12" },
  { value: 2, label: "Not for me", fill: "#FFC49B", mouth: "M10 21q6 -4 12 0" },
  { value: 1, label: "Hated it", fill: "#FFA596", mouth: "M10 23q6 -8 12 0" },
];
export type Option = { value: string; label: string };
export const AGAIN: Option[] = [
  { value: "yes", label: "Yes" },
  { value: "maybe", label: "Maybe" },
  { value: "no", label: "No" },
];
export const COMPANY: Option[] = [
  { value: "solo", label: "Solo" },
  { value: "known", label: "People I know" },
];
export const GOOD: Option[] = [
  { value: "topic", label: "The topic" },
  { value: "people", label: "The people" },
  { value: "venue", label: "The venue" },
  { value: "new", label: "Something new" },
  { value: "price", label: "The price" },
  { value: "other", label: "Other" },
];
export const BAD: Option[] = [
  { value: "topic", label: "The topic" },
  { value: "people", label: "The people" },
  { value: "venue", label: "The venue" },
  { value: "unexpected", label: "Not what I expected" },
  { value: "price", label: "The price" },
  { value: "other", label: "Other" },
];
export const REASONS: Option[] = [
  { value: "different_event", label: "Went to a different event" },
  { value: "work", label: "Work" },
  { value: "tired", label: "Too tired" },
  { value: "mood", label: "Wasn't feeling it" },
  { value: "plans_changed", label: "Plans changed" },
  { value: "alone", label: "No one to go with" },
  { value: "no_entry", label: "Couldn't get in" },
  { value: "other", label: "Other" },
];
export const OTHER_LENGTH = 200;
export const NOTE_LENGTH = 2000;

export type Attendance = {
  went: boolean;
  rating: number | null;
  again: string | null;
  company: string | null;
  metSomeone: boolean;
  good: string[];
  bad: string[];
  reasons: string[];
  goodOther: string;
  badOther: string;
  reasonsOther: string;
  note: string;
};
// By event. An event without an entry hasn't been logged.
export type Logs = Record<string, Attendance>;

const EMPTY: Omit<Attendance, "went"> = {
  rating: null, again: null, company: null, metSomeone: false, good: [], bad: [], reasons: [], goodOther: "", badOther: "", reasonsOther: "", note: "",
};

// Changing the answer keeps the rest in hand, so changing it back loses nothing.
export const answerWent = (a: Attendance | undefined, went: boolean): Attendance => ({ ...EMPTY, ...a, went });

// Two separate questions. "It was okay" gets both, and no rating gets neither.
export const asksGood = (a: Attendance) => a.went && a.rating != null && a.rating >= 3;
export const asksBad = (a: Attendance) => a.went && a.rating != null && a.rating <= 3;

// What gets saved: only the answers to questions that apply.
export function applicable(a: Attendance): Attendance {
  const good = asksGood(a) ? a.good : [];
  const bad = asksBad(a) ? a.bad : [];
  const reasons = a.went ? [] : a.reasons;
  const other = (picked: string[], text: string) => (picked.includes("other") ? text.trim() : "");
  return {
    went: a.went,
    rating: a.went ? a.rating : null,
    again: a.went ? a.again : null,
    company: a.went ? a.company : null,
    metSomeone: a.went && a.metSomeone,
    good,
    bad,
    reasons,
    goodOther: other(good, a.goodOther),
    badOther: other(bad, a.badOther),
    reasonsOther: other(reasons, a.reasonsOther),
    note: a.note.trim(),
  };
}

export const sameAttendance = (a: Attendance | undefined, b: Attendance | undefined) =>
  a && b ? JSON.stringify(applicable(a)) === JSON.stringify(applicable(b)) : a === b;

export function headline(a: Attendance) {
  if (!a.went) return a.reasons.includes("different_event") ? "You still got out. Nice!" : "No worries, it happens.";
  return a.rating != null && a.rating <= 2 ? "Thanks for giving it a try." : "Woohoo!";
}

// "Liked it · Solo", or the reasons for not going.
export function summary(attendance: Attendance) {
  const a = applicable(attendance);
  const label = (options: Option[], value: string | null) => options.find((o) => o.value === value)?.label;
  if (!a.went) return a.reasons.map((r) => (r === "other" && a.reasonsOther) || label(REASONS, r)).join(", ");
  return [RATINGS.find((r) => r.value === a.rating)?.label, label(COMPANY, a.company), a.metSomeone && "Met someone new"].filter(Boolean).join(" · ");
}
