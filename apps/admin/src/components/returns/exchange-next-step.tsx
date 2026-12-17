'use client'

import { returnActions } from '@commerce/core/returns'
import { CheckIcon, Clock, PackageCheck, PackageOpen } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import NextStepBanner from '@/components/layout/next-step-banner'
import { exchangeDetailContent } from '@/data/aftercare'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { type AftercareCardProps, type ExchangeSide, maySendNewItem } from './aftercare-types'
import ReceiveDialog from './receive-dialog'
import ReturnDecisionCard from './return-decision-card'
import { useReturnAction } from './use-return-action'

type ExchangeNextStepProps = AftercareCardProps & {
  exchange: ExchangeSide
  /** The new item in a few words ("Navy / L"). */
  item: string
  /** Staff are choosing another offer after a "no" (or before any answer). */
  changing: boolean
  onChange: () => void
}

/** The banner over an exchange: decide, wait for the customer's answer, receive, send. */
export default function ExchangeNextStep({
  detail: r,
  more,
  exchange,
  item,
  changing,
  onChange,
  onChanged,
}: ExchangeNextStepProps) {
  // Hooks
  const copy = useCopy(exchangeDetailContent)
  const { decision, receive } = useCopy(returnDetailContent)
  const [receiving, setReceiving] = useState(false)
  const { busy, act } = useReturnAction(onChanged)

  // Helpers
  const can = returnActions(r)
  const offer = r.status === 'requested' ? r.offer : null

  // Event handlers
  const handleAnswer = (yes: boolean) =>
    act(async () => {
      await api.aftercare.answerOffer({ id: r.id, yes })
      return copy.offer.answered
    })
  const handleSend = () =>
    act(async () => copy.send.done((await api.aftercare.sendNewItem({ id: r.id })).orderNumber))
  const handleReceived = () => {
    setReceiving(false)
    onChanged()
  }

  // Early returns
  if (offer && !changing) {
    const what =
      offer.choice === 'variant'
        ? (exchange.choices?.variants.find((v) => v.variantId === offer.variantId)?.title ?? item)
        : copy.offer.what[offer.choice]
    return offer.answer === 'no' ? (
      <NextStepBanner
        tone="attention"
        eyebrow={decision.title}
        title={copy.offer.noTitle(what)}
        body={copy.offer.noBody}
        icon={<Clock aria-hidden="true" />}
        actions={<Button onClick={onChange}>{copy.offer.change}</Button>}
      />
    ) : (
      <NextStepBanner
        tone="attention"
        eyebrow={copy.offer.eyebrow}
        title={copy.offer.title(what)}
        body={copy.offer.body}
        icon={<Clock aria-hidden="true" />}
        actions={
          <>
            <Button variant="ghost" disabled={busy} onClick={onChange}>
              {copy.offer.change}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => handleAnswer(false)}>
              {copy.offer.no}
            </Button>
            <Button loading={busy} onClick={() => handleAnswer(true)}>
              {copy.offer.yes}
            </Button>
          </>
        }
      />
    )
  }
  if (can.approve || can.arrangePickup) {
    // A sold-out size is settled by the offer card under the swap instead.
    if (can.approve && (exchange.soldOut || changing)) return null
    return (
      <ReturnDecisionCard
        detail={r}
        can={can}
        onChanged={onChanged}
        words={{
          heading: copy.approve.heading,
          body: copy.approve.body(item),
          approve: copy.approve.button,
          receiveHeading: copy.receive.heading,
          receiveBody: copy.receive.body[more.rules.sendWhen](item),
          decline: copy.reject,
        }}
      />
    )
  }
  const maySend = maySendNewItem(r, more) && !exchange.soldOut
  if (!can.receive && !maySend) return null

  // Render logic
  return (
    <>
      <NextStepBanner
        tone="action"
        eyebrow={decision.nextEyebrow}
        title={can.receive ? copy.receive.heading : copy.send.heading(item)}
        body={
          can.receive && r.preferredResolution === 'exchange' && !more.newOrder
            ? copy.receive.body[more.rules.sendWhen](item)
            : can.receive
              ? decision.receiveBody
              : copy.send.body
        }
        icon={
          can.receive ? <PackageOpen aria-hidden="true" /> : <PackageCheck aria-hidden="true" />
        }
        actions={
          <>
            {maySend ? (
              <Button
                variant={can.receive ? 'outline' : 'default'}
                loading={busy}
                onClick={handleSend}
              >
                <CheckIcon aria-hidden="true" />
                {copy.send.button}
              </Button>
            ) : null}
            {can.receive ? (
              <Button onClick={() => setReceiving(true)}>
                <PackageCheck aria-hidden="true" />
                {receive.button}
              </Button>
            ) : null}
          </>
        }
      />
      <ReceiveDialog
        returnId={r.id}
        open={receiving}
        restockByDefault={r.policy.restockAutomatically}
        onClose={() => setReceiving(false)}
        onDone={handleReceived}
      />
    </>
  )
}
