'use client'

import {
  ArrowLeftRight,
  CancelCircle,
  Clock,
  Gift,
  type IconComponent,
  RotateCcw,
  Send,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import { exchangeDetailContent } from '@/data/aftercare'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { type AftercareCardProps, type ExchangeSide, variantName } from './aftercare-types'
import RejectDialog from './reject-dialog'
import { useReturnAction } from './use-return-action'

type ExchangeOfferCardProps = Omit<AftercareCardProps, 'more'> & { exchange: ExchangeSide }

type Choice = 'variant' | 'wait' | 'store_credit' | 'refund'
type Variant = NonNullable<ExchangeSide['choices']>['variants'][number]

const canOffer = (v: Variant) => !v.current && !v.soldOut
const firstOffer = (e: ExchangeSide) => e.choices?.variants.find(canOffer)

/** The wanted size has gone: offer another one, waiting for stock, store credit or a refund. */
export default function ExchangeOfferCard({
  detail: r,
  exchange,
  onChanged,
}: ExchangeOfferCardProps) {
  // Hooks
  const { soldOut: copy, offer: offerCopy, reject } = useCopy(exchangeDetailContent)
  const fmt = useFormat()
  const [choice, setChoice] = useState<Choice>(firstOffer(exchange) ? 'variant' : 'wait')
  const [variantId, setVariantId] = useState<string | null>(
    () => firstOffer(exchange)?.variantId ?? null,
  )
  const [declining, setDeclining] = useState(false)
  const { busy, act } = useReturnAction(onChanged)

  // Helpers
  const tile = (key: Choice, icon: IconComponent, label: string, hint: string) => (
    <ChoiceCard
      layout="row"
      showCheck
      icon={icon}
      label={label}
      description={hint}
      selected={choice === key}
      onSelect={() => setChoice(key)}
    />
  )
  const stockOf = (v: Variant) =>
    v.current
      ? copy.sentBack
      : v.soldOut
        ? copy.none
        : v.free === null
          ? copy.freeUnknown
          : copy.free(v.free)

  // Event handlers
  const handleSend = () =>
    act(async () => {
      await api.aftercare.offer({
        id: r.id,
        choice,
        ...(choice === 'variant' && variantId ? { variantId } : {}),
      })
      return copy.sent
    })

  // Render logic
  const variants = exchange.choices?.variants ?? []
  const picked = variants.find((v) => v.variantId === variantId)
  const product = exchange.lines[0]?.title ?? ''
  const offered =
    choice === 'variant' ? variantName(picked?.title, product) : offerCopy.what[choice]

  return (
    <>
      <DataCard
        title={copy.choose}
        subtitle={copy.chooseHint}
        className="border-ink-strong"
        bodyClassName="flex flex-col gap-2.5"
      >
        {variants.some(canOffer)
          ? tile('variant', ArrowLeftRight, copy.variant, copy.variantHint)
          : null}
        {choice === 'variant' ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
            {variants.map((v) => (
              <button
                key={v.variantId}
                type="button"
                aria-pressed={v.variantId === variantId}
                disabled={!canOffer(v)}
                onClick={() => setVariantId(v.variantId)}
                className={cn(
                  'flex min-h-11 flex-col rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/40 disabled:bg-muted disabled:text-muted-foreground',
                  v.variantId === variantId
                    ? 'border-primary bg-primary-soft'
                    : 'border-input enabled:hover:bg-muted/60',
                )}
              >
                <span className="text-body font-medium">{variantName(v.title, product)}</span>
                <span className="text-caption text-muted-foreground">{stockOf(v)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {tile(
          'wait',
          Clock,
          copy.wait,
          exchange.expectedOn ? copy.waitOn(fmt.date(exchange.expectedOn)) : copy.waitUnknown,
        )}
        {tile('store_credit', Gift, copy.credit, copy.creditHint)}
        {tile('refund', RotateCcw, copy.refund, copy.refundHint)}
        <div className="flex flex-wrap justify-end gap-2 pt-1.5">
          <Button
            variant="outline"
            className="text-danger"
            disabled={busy}
            onClick={() => setDeclining(true)}
          >
            <CancelCircle aria-hidden="true" />
            {copy.decline}
          </Button>
          <Button loading={busy} disabled={choice === 'variant' && !variantId} onClick={handleSend}>
            <Send aria-hidden="true" />
            {copy.send(offered)}
          </Button>
        </div>
      </DataCard>
      <RejectDialog
        returnId={r.id}
        words={reject}
        open={declining}
        onClose={() => setDeclining(false)}
        onDone={onChanged}
      />
    </>
  )
}
