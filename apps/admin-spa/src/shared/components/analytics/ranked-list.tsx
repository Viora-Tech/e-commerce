export type RankedRow = {
  key: string
  label: string
  /** The figure on the right, already formatted. */
  value: string
  /** 0..1 of the biggest row, sizing the bar. */
  share: number
}

type RankedListProps = { rows: RankedRow[] }

const MAX_ROWS = 6

/**
 * Shopify's "by product / by channel / by location" body: each row's name and figure on one
 * line with a thin bar under it, longest first, at most six rows.
 */
export default function RankedList({ rows }: RankedListProps) {
  // Render logic
  return (
    <ul className="flex flex-col gap-3 pt-1">
      {rows.slice(0, MAX_ROWS).map((row) => (
        <li key={row.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-body">
            <span className="min-w-0 truncate text-foreground">{row.label}</span>
            <span className="shrink-0 text-ink-strong tabular-nums">{row.value}</span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-chart-1/70"
              style={{ width: `${Math.max(2, Math.round(row.share * 100))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}
