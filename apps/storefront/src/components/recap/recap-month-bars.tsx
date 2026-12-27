import type { RecapContent } from '@/data/recap'

type RecapMonthBarsProps = {
  /** Orders per month, January to December. */
  months: number[]
  busiest: number
  copy: RecapContent
}

/** Orders per month as bars (Figma 8 "02 Your orders"): light bars, the busiest month violet. */
export default function RecapMonthBars({ months, busiest, copy }: RecapMonthBarsProps) {
  const most = Math.max(1, ...months)
  return (
    <div role="img" aria-label={copy.orders.barsLabel(busiest)} className="w-full">
      <div className="grid h-[13rem] grid-cols-12 items-end gap-[0.5625rem] lg:h-[18rem]">
        {months.map((n, m) => (
          <div
            key={copy.orders.monthLetter(m) + String(m)}
            className="relative flex h-full flex-col justify-end"
          >
            {m === busiest ? (
              <span className="absolute inset-x-[-1rem] -top-6 text-center font-recap-body text-[0.75rem] text-recap-lilac">
                {copy.orders.busiest}
              </span>
            ) : null}
            <div
              className={`w-full rounded-[0.1875rem] ${m === busiest ? 'bg-recap-violet' : n > 0 ? 'bg-recap-bar' : 'bg-recap-line'}`}
              style={{ height: n > 0 ? `${Math.max(12, (n / most) * 100)}%` : '0.375rem' }}
            />
          </div>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-12 gap-[0.5625rem] text-center font-recap-body text-[0.6875rem]">
        {months.map((_, m) => (
          <span
            key={copy.orders.monthLetter(m) + String(m)}
            className={m === busiest ? 'text-recap-lilac' : 'text-recap-muted'}
          >
            {copy.orders.monthLetter(m)}
          </span>
        ))}
      </div>
    </div>
  )
}
