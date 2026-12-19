import { signed } from '@/lib/analytics-range'
import StatusChip from './status-chip'

type ChangeChipProps = {
  /** Null when there is nothing to compare with: no chip then. */
  change: number | null
  /** How the number reads: "{n}%" or "{n} pts". */
  format?: (signed: string) => string
}

const percent = (n: string) => `${n}%`

/** "+12%" in green, "-3%" in red, "0%" in grey. */
export default function ChangeChip({ change, format = percent }: ChangeChipProps) {
  // Early returns
  if (change === null) return null

  return (
    <StatusChip
      tone={change > 0 ? 'ok' : change < 0 ? 'bad' : 'idle'}
      label={format(signed(change))}
      dot={false}
    />
  )
}
