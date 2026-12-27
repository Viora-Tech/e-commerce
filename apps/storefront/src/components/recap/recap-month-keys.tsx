import type { RecapContent } from '@/data/recap'

type RecapMonthKeysProps = {
  /** Orders per month, January to December. */
  months: number[]
  busiest: number
  copy: RecapContent
}

/** Rows of keys per month; a busier month lights more of its column. */
const ROWS = 3

/** How many keys a month lights: none without orders, then 1 to 3 by its share of the busiest. */
function lit(n: number, most: number): number {
  if (n <= 0) return 0
  return Math.min(ROWS, Math.max(1, Math.round((n / most) * ROWS)))
}

/**
 * The orders slide's keyboard (Figma 7b "Orders"): twelve columns of keys, violet where the
 * customer ordered, cyan for the busiest month, the month letters under them.
 */
export default function RecapMonthKeys({ months, busiest, copy }: RecapMonthKeysProps) {
  const most = Math.max(1, ...months)
  return (
    <div className="w-full" aria-hidden>
      <div className="grid grid-cols-12 gap-1.5 lg:gap-2">
        {months.map((n, m) => {
          const on = lit(n, most)
          return (
            <div key={copy.orders.month(m)} className="flex flex-col gap-1.5 lg:gap-2">
              {Array.from({ length: ROWS }, (_, r) => {
                const isLit = r >= ROWS - on
                return (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: three fixed rows of a column.
                    key={r}
                    className={`aspect-square rounded-[0.25rem] ${isLit ? (m === busiest ? 'bg-recap-cyan' : 'bg-recap-violet') : 'bg-recap-key'}`}
                  />
                )
              })}
            </div>
          )
        })}
      </div>
      <div className="mt-2 grid grid-cols-12 gap-1.5 text-center font-recap-label text-[0.625rem] font-semibold lg:gap-2">
        {months.map((_, m) => (
          <span
            key={copy.orders.month(m)}
            className={m === busiest ? 'text-recap-cyan' : 'text-recap-muted'}
          >
            {copy.orders.monthLetter(m)}
          </span>
        ))}
      </div>
    </div>
  )
}
