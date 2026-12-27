type SlideSinceDotsProps = {
  /** The last 24 months up to December of the recap year; true where the customer ordered. */
  dots: boolean[]
  year: number
  label: string
}

/** The since slide's picture (Figma 8 "09 Since"): one dot per month, violet where they ordered. */
export default function SlideSinceDots({ dots, year, label }: SlideSinceDotsProps) {
  return (
    <div className="w-full max-w-[22rem] lg:max-w-[28rem]">
      <div role="img" aria-label={label} className="grid grid-cols-6 gap-x-4 gap-y-4">
        {dots.map((on, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: one dot per month, in calendar order.
            key={i}
            className={`mx-auto aspect-square w-full max-w-[1.75rem] rounded-full ${on ? 'bg-recap-violet' : 'bg-recap-line'}`}
          />
        ))}
      </div>
      <div className="mt-4 flex justify-between font-recap-body text-[0.6875rem] text-recap-muted">
        <span>{year - 1}</span>
        <span>{year}</span>
      </div>
    </div>
  )
}
