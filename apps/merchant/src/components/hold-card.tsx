import { Text } from 'react-native'
import { takePaymentHi } from '@/data/hi/take-payment'
import { takePaymentCopy } from '@/data/take-payment'
import { useDraftHold } from '@/hooks/use-draft-hold'
import { fill, useCopy } from '@/lib/copy'
import { comingDay } from '@/lib/draft-hold'
import type { DraftDetail } from '@/lib/draft-types'
import { clock, shortDate } from '@/lib/format'
import SwitchRow from './switch-row'
import TrayCard from './tray-card'

type HoldCardProps = { draft: DraftDetail; name: string; disabled: boolean }

/** "Keep the items for Riya" (Figma V2 Take payment): nobody else can buy them meanwhile. */
export default function HoldCard({ draft, name, disabled }: HoldCardProps) {
  // Hooks
  const { hold: copy, problems } = useCopy(takePaymentCopy, takePaymentHi)
  const hold = useDraftHold(draft.id, draft.reservedUntil, {
    failed: copy.failed,
    releaseFailed: copy.releaseFailed,
    queued: problems.queued,
  })

  // Helpers
  const whenWords = (until: Date) => {
    const at = clock(until)
    const day = comingDay(until)
    return day === 'later' ? `${shortDate(until)}, ${at}` : fill(copy[day], { at })
  }

  // Render logic
  const body = hold.busy
    ? copy.busy
    : hold.until
      ? fill(copy.on, { when: whenWords(hold.until) })
      : copy.off

  return (
    <TrayCard gapClass="gap-2">
      <SwitchRow
        label={fill(copy.title, { name })}
        body={body}
        value={hold.until !== null}
        disabled={disabled || hold.busy}
        onChange={(on) => void hold.set(on)}
      />
      {hold.error ? (
        <Text accessibilityRole="alert" className="font-body text-note text-bad">
          {hold.error}
        </Text>
      ) : null}
    </TrayCard>
  )
}
