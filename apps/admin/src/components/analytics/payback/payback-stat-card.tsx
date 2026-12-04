import { Card } from '@commerce/ui/shadcn/card'
import type { ReactNode } from 'react'

type PaybackStatCardProps = {
  label: string
  /** Already formatted. */
  value: string
  note: string
  /** A chip beside the figure ("Business paid back"). */
  badge?: ReactNode
}

/** One of the four separate summary cards across the top of Product payback. */
export default function PaybackStatCard({ label, value, note, badge }: PaybackStatCardProps) {
  // Render logic
  return (
    <Card className="gap-1 rounded-lg p-4">
      <p className="text-caption text-muted-foreground">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xl font-semibold tabular-nums text-ink-strong">{value}</p>
        {badge}
      </div>
      <p className="text-caption text-muted-foreground">{note}</p>
    </Card>
  )
}
