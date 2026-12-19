import { useState } from 'react'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useCopy } from '@/lib/copy'
import type { ReturnStep } from '@/lib/return-steps'
import type { ReturnDetail } from '@/lib/return-types'
import PillButton from './pill-button'
import ReturnDeclineSheet from './return-decline-sheet'
import ReturnPickupSheet from './return-pickup-sheet'
import ReturnReceiveSheet from './return-receive-sheet'
import ReturnRefundSheet from './return-refund-sheet'
import ReturnReplaceSheet from './return-replace-sheet'

type ReturnActionsProps = {
  detail: ReturnDetail
  steps: ReturnStep[]
  name: string
  /** The exchange's new item in a few words. */
  item: string
  /** The last call got no clear answer: nothing is offered until the return is read again. */
  unsure: boolean
  checking: boolean
  onUnsure: () => void
  onCheck: () => void
}

/** Red for what takes money out or turns the customer down. */
const RED: ReadonlySet<ReturnStep> = new Set(['decline', 'refund'])

type Asked = { step: ReturnStep; n: number; open: boolean }

/** The buttons of a return, the main step first; each opens a sheet that says what will happen. */
export default function ReturnActions({
  detail: r,
  steps,
  name,
  item,
  unsure,
  checking,
  onUnsure,
  onCheck,
}: ReturnActionsProps) {
  // Hooks
  const { act: copy } = useCopy(returnsCopy, returnsHi)
  const [asked, setAsked] = useState<Asked | null>(null)

  // Event handlers
  const handleAsk = (step: ReturnStep) => setAsked({ step, n: (asked?.n ?? 0) + 1, open: true })
  const handleClose = () => setAsked((now) => (now ? { ...now, open: false } : now))

  // Render logic
  const [main, ...rest] = steps
  const shared = { name, open: asked?.open ?? false, onClose: handleClose, onUnsure }
  const step = asked?.step

  return (
    <>
      {unsure ? (
        <View accessibilityRole="alert" className="gap-2.5 rounded-field bg-warn-soft p-3.5">
          <Text className="font-body-semibold text-body text-warn-ink">{copy.checkTitle}</Text>
          <Text className="font-body text-note text-warn-ink">{copy.checkBody}</Text>
          <View className="flex-row">
            <PillButton
              label={copy.check}
              tone="light"
              size="small"
              busy={checking}
              onPress={onCheck}
            />
          </View>
        </View>
      ) : main ? (
        <View className="gap-2">
          <PillButton
            arrow
            haptic
            label={copy[main]}
            tone={RED.has(main) ? 'danger' : 'accent'}
            onPress={() => handleAsk(main)}
          />
          {rest.map((s) => (
            <PillButton
              key={s}
              label={copy[s]}
              tone={RED.has(s) ? 'danger' : 'light'}
              onPress={() => handleAsk(s)}
            />
          ))}
        </View>
      ) : null}
      {/* A new key for each opening, so a sheet always starts from how the return is now. */}
      {step === 'approve' || step === 'arrange' ? (
        <ReturnPickupSheet key={asked?.n} {...shared} detail={r} mode={step} />
      ) : step === 'decline' ? (
        <ReturnDeclineSheet key={asked?.n} {...shared} id={r.id} />
      ) : step === 'receive' ? (
        <ReturnReceiveSheet key={asked?.n} {...shared} detail={r} />
      ) : step === 'refund' ? (
        <ReturnRefundSheet key={asked?.n} {...shared} detail={r} />
      ) : step === 'replace' ? (
        <ReturnReplaceSheet key={asked?.n} {...shared} id={r.id} item={item} />
      ) : null}
    </>
  )
}
