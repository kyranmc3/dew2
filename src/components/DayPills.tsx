// Weekdays are numbered as in getUTCDay, so 0 is Sunday.
const DAYS = [
  { n: 1, short: "M", full: "Monday" },
  { n: 2, short: "T", full: "Tuesday" },
  { n: 3, short: "W", full: "Wednesday" },
  { n: 4, short: "Th", full: "Thursday" },
  { n: 5, short: "F", full: "Friday" },
  { n: 6, short: "Sa", full: "Saturday" },
  { n: 0, short: "Su", full: "Sunday" },
];

type Props = {
  selected: number[];
  onToggle: (n: number) => void;
  counts?: Record<number, number>; // events on each day, shown under it
  disabled?: number[];
};

export default function DayPills({ selected, onToggle, counts, disabled = [] }: Props) {
  return (
    <ul className={`pills${counts ? " with-counts" : ""}`} aria-label="Days">
      {DAYS.map((d) => {
        const on = selected.includes(d.n);
        const count = counts?.[d.n] ?? 0;
        return (
          <li key={d.n} className={on ? "on" : ""}>
            <button
              type="button"
              aria-pressed={on}
              aria-label={counts ? `${d.full}, ${count} event${count === 1 ? "" : "s"}` : d.full}
              disabled={disabled.includes(d.n)}
              onClick={() => onToggle(d.n)}
            >
              {d.short}
              {counts && <span className="day-count">{count}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
