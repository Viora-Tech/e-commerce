import { useRouter } from 'expo-router'
import { CircleAlert, Send } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import { takePaymentHi } from '@/data/hi/take-payment'
import { takePaymentCopy } from '@/data/take-payment'
import type { MadeOrder, TakePayment } from '@/hooks/use-take-payment'
import { fill, useCopy } from '@/lib/copy'
import type { PaidWith } from '@/lib/draft-types'
import ChoiceChips from './choice-chips'
import EmptyCard from './empty-card'
import NoticeCard from './notice-card'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type PaymentDoneProps = {
  pay: TakePayment
  /** Set when the order is made but the money could not be written down. */
  made: MadeOrder | null
  email: string
  amount: string
  onOrder: () => void
}

/** After the last tap: the link is sent, or the order is made and still has to be marked paid. */
export default function PaymentDone({ pay, made, email, amount, onOrder }: PaymentDoneProps) {
  // Hooks
  const copy = useCopy(takePaymentCopy, takePaymentHi)
  const router = useRouter()
  const [paidWith, setPaidWith] = useState<PaidWith>('upi')

  // Event handlers
  const handleDone = () => {
    if (router.canDismiss()) router.dismissAll()
    else router.replace('/')
  }

  // Early returns
  if (!made) {
    return (
      <>
        <EmptyCard
          icon={Send}
          edge={copy.sent.edge}
          title={copy.sent.title}
          body={fill(copy.sent.body, { email, amount })}
        />
        <PillButton label={copy.sent.done} haptic onPress={handleDone} />
      </>
    )
  }

  return (
    <>
      <NoticeCard
        tone="bad"
        icon={CircleAlert}
        title={fill(copy.problems.notRecorded, { n: made.number })}
        body={pay.problem ?? copy.confirm.how}
      />
      <TrayCard>
        <ChoiceChips<PaidWith>
          label={copy.confirm.how}
          options={(['upi', 'bank_transfer', 'cash'] as const).map((value) => ({
            value,
            label: copy.confirm.with[value],
          }))}
          value={paidWith}
          disabled={pay.busy}
          onChange={setPaidWith}
        />
      </TrayCard>
      <View className="gap-2">
        <PillButton
          label={copy.buttons.record}
          haptic
          busy={pay.busy}
          disabled={pay.queued}
          onPress={() => void pay.recordAgain(paidWith)}
        />
        <PillButton
          label={copy.buttons.seeOrder}
          tone="light"
          disabled={pay.busy}
          onPress={onOrder}
        />
      </View>
    </>
  )
}
