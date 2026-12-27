type RecapDotGridProps = {
  you: string
  label: string
}

const COLS = 16
const ROWS = 11
/** Where "you" sits: a little right of the middle, as in the frame. */
const YOU = 6 * COLS + 10

/** The club picture (Figma 8 "11 One-order club"): a field of grey dots with one violet "you". */
export default function RecapDotGrid({ you, label }: RecapDotGridProps) {
  return (
    <div
      role="img"
      aria-label={label}
      className="grid w-full max-w-[22rem] gap-y-3.5"
      style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: COLS * ROWS }, (_, i) =>
        i === YOU ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed dots.
          <span key={i} className="relative mx-auto size-[0.4375rem] rounded-full bg-recap-lilac">
            <span className="absolute -top-4 left-1/2 -translate-x-1/2 font-recap-body text-[0.625rem] text-recap-lilac">
              {you}
            </span>
          </span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed dots.
          <span key={i} className="mx-auto size-[0.25rem] rounded-full bg-recap-muted/45" />
        ),
      )}
    </div>
  )
}
