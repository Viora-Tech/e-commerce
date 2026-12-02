import { cn } from '@commerce/ui/lib/utils'
import { Card } from '@commerce/ui/shadcn/card'

export type SeoStatTile = {
  id: string
  label: string
  /** Already formatted. */
  value: string
  /** A short line under the figure ("out of 100 · Looking good"). */
  note?: string
  /** Colours the figure: a high-impact count in red, a good score in green. */
  tone?: 'danger' | 'warning' | 'success'
}

type SeoStatTilesProps = {
  tiles: SeoStatTile[]
}

const TONE = {
  danger: 'text-danger',
  warning: 'text-warning-foreground dark:text-warning',
  success: 'text-success',
} as const

/**
 * Booster SEO's report tiles ("Total Fixes 316", "Title Tags Fixed 144"): one card per figure,
 * a centred label over one big number, in a grid with gaps between the cards.
 */
export default function SeoStatTiles({ tiles }: SeoStatTilesProps) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles.map((t) => (
        <Card key={t.id} gap="none" inset={4} className="items-center py-5 text-center">
          <span className="text-body font-medium text-ink-strong">{t.label}</span>
          <span
            className={cn('mt-2 text-stat tabular-nums', t.tone ? TONE[t.tone] : 'text-ink-strong')}
          >
            {t.value}
          </span>
          {t.note ? (
            <span className="mt-1 text-caption text-muted-foreground">{t.note}</span>
          ) : null}
        </Card>
      ))}
    </div>
  )
}
