type Props = { name: string; went: boolean | undefined; onAnswer: (went: boolean) => void };

export default function GoButtons({ name, went, onAnswer }: Props) {
  return (
    <div className="go" role="group" aria-label={`Did you go to ${name}?`}>
      <button type="button" className={`btn${went === true ? " on" : ""}`} aria-pressed={went === true} onClick={() => onAnswer(true)}>
        {went === true ? "✓ " : ""}I went
      </button>
      <button type="button" className={`btn${went === false ? " on-neutral" : ""}`} aria-pressed={went === false} onClick={() => onAnswer(false)}>
        {went === false ? "✓ " : ""}Didn&apos;t make it
      </button>
    </div>
  );
}
