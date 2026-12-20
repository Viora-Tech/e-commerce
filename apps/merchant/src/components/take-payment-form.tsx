import { Banknote, CircleCheck, Mail, Send } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { takePaymentHi } from '@/data/hi/take-payment'
import { takePaymentCopy } from '@/data/take-payment'
import { useCan } from '@/hooks/use-member'
import { sentWords, type TakePayment } from '@/hooks/use-take-payment'
import { fill, useCopy } from '@/lib/copy'
import { dueOf } from '@/lib/draft-payment'
import type { DraftDetail, PaidWith } from '@/lib/draft-types'
import { money } from '@/lib/format'
import ChoiceChips from './choice-chips'
import CollectCard from './collect-card'
import ConfirmSheet from './confirm-sheet'
import Eyebrow from './eyebrow'
import HoldCard from './hold-card'
import PageHeader from './page-header'
import PayOption from './pay-option'
import PillButton from './pill-button'
import Screen from './screen'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type TakePaymentFormProps = {
  draft: DraftDetail
  pay: TakePayment
  eyebrow: string
}

type Method = 'link' | 'cod' | 'paid'

const ICONS = { link: Mail, cod: Banknote, paid: CircleCheck } as const
const PAID_WITH = ['upi', 'bank_transfer', 'cash'] as const

/** "How will Riya pay?" Each choice names what its button does, and asks once more before it does. */
export default function TakePaymentForm({ draft, pay, eyebrow }: TakePaymentFormProps) {
  // Hooks
  const copy = useCopy(takePaymentCopy, takePaymentHi)
  const can = useCan()
  const [asking, setAsking] = useState(false)
  const [paidWith, setPaidWith] = useState<PaidWith>('upi')
  const [picked, setPicked] = useState<Method | null>(null)

  // Event handlers
  const handlePick = (next: Method) => () => {
    pay.clearProblem()
    setPicked(next)
  }
  const handleConfirm = async () => {
    if (method === 'link') await pay.sendLink()
    else if (method === 'cod') await pay.makeOrder({ method: 'cod' })
    else if (method === 'paid') await pay.makeOrder({ method: 'manual', paidWith })
    setAsking(false)
  }

  // Render logic
  const due = dueOf(draft)
  const abroad = !!draft.shippingAddress && (draft.shippingAddress.country || 'IN') !== 'IN'
  const methods: Method[] = [
    ...(due > 0 ? (['link'] as const) : []),
    ...(due > 0 && !abroad ? (['cod'] as const) : []),
    // Writing the money down is the same right as on the order page.
    ...(can('orders.write') || due === 0 ? (['paid'] as const) : []),
  ]
  const method =
    picked && methods.includes(picked)
      ? picked
      : (methods.find((m) => m !== 'link' || !!draft.email) ?? null)
  const full = draft.customer?.name?.trim() || draft.shippingAddress?.name?.trim() || ''
  const name = full.split(/\s+/)[0] || copy.someone
  const amount = money(due)
  const email = draft.email ?? ''
  const sentAt = pay.sentAt === null ? null : sentWords(pay.sentAt)
  const bodies: Record<Method, string> = {
    link: !email
      ? copy.methods.linkNoEmail
      : sentAt
        ? fill(copy.methods.linkSent, { at: sentAt, email })
        : fill(copy.methods.linkBody, { email }),
    cod: fill(copy.methods.codBody, { amount }),
    paid: copy.methods.paidBody,
  }
  const again = method === 'link' && sentAt !== null
  const words = {
    link: {
      title: fill(again ? copy.confirm.againTitle : copy.confirm.linkTitle, { name }),
      body: fill(again ? copy.confirm.againBody : copy.confirm.linkBody, {
        email,
        amount,
        at: sentAt ?? '',
      }),
    },
    cod: { title: copy.confirm.codTitle, body: fill(copy.confirm.codBody, { amount }) },
    paid: { title: copy.confirm.paidTitle, body: fill(copy.confirm.paidBody, { amount }) },
  }
  const mail = email ? fill(copy.confirm.mail, { email }) : copy.confirm.noMail
  const button = method ? (again ? copy.buttons.linkAgain : copy.buttons[method]) : ''
  const locked = pay.busy || pay.doubt !== null || pay.queued
  const ready = method !== null && !locked && pay.sentKnown && (method !== 'link' || email !== '')

  return (
    <>
      <Screen
        withTabBar={false}
        header={<PageHeader back eyebrow={eyebrow} title={copy.title} />}
        footer={
          <View className="gap-2 pt-2">
            <Text
              accessibilityRole={pay.problem ? 'alert' : undefined}
              accessibilityLiveRegion="polite"
              className={`text-center font-body text-note ${pay.problem ? 'text-bad' : 'text-muted'}`}
            >
              {pay.problem ?? (method ? fill(copy.says[method], { email }) : '')}
            </Text>
            {pay.doubt ? (
              <PillButton
                label={copy.buttons.check}
                tone="strong"
                busy={pay.busy}
                onPress={() => void pay.check()}
              />
            ) : (
              <PillButton
                label={button}
                arrow
                {...(method === 'link' ? { icon: Send } : {})}
                haptic
                busy={pay.busy}
                disabled={!ready}
                onPress={() => setAsking(true)}
              />
            )}
          </View>
        }
      >
        <StaggerItem index={0}>
          <CollectCard draft={draft} name={full || copy.someone} />
        </StaggerItem>
        <StaggerItem index={1}>
          <View className="gap-2.5">
            <View className="px-2 pt-1">
              <Eyebrow>{fill(copy.question, { name })}</Eyebrow>
            </View>
            <TrayCard inset="list" gapClass="gap-1">
              {methods.map((m) => (
                <PayOption
                  key={m}
                  icon={ICONS[m]}
                  label={copy.methods[m]}
                  body={bodies[m]}
                  on={m === method}
                  disabled={locked || (m === 'link' && !email)}
                  onPress={handlePick(m)}
                />
              ))}
            </TrayCard>
          </View>
        </StaggerItem>
        {method === 'link' ? (
          <StaggerItem index={2}>
            <HoldCard draft={draft} name={name} disabled={pay.busy} />
          </StaggerItem>
        ) : null}
      </Screen>
      {method ? (
        <ConfirmSheet
          open={asking}
          title={words[method].title}
          body={method === 'link' ? words.link.body : `${words[method].body} ${mail}`}
          confirmLabel={copy.confirm[method]}
          busy={pay.busy}
          onConfirm={() => void handleConfirm()}
          onClose={() => setAsking(false)}
        >
          {method === 'paid' && due > 0 ? (
            <TrayCard>
              <ChoiceChips<PaidWith>
                label={copy.confirm.how}
                options={PAID_WITH.map((value) => ({ value, label: copy.confirm.with[value] }))}
                value={paidWith}
                disabled={pay.busy}
                onChange={setPaidWith}
              />
            </TrayCard>
          ) : null}
        </ConfirmSheet>
      ) : null}
    </>
  )
}
