'use client'

import { formatPaise } from '@commerce/blocks'
import type { SavedAddress, SwapVariant } from '@commerce/core'
import type { ExchangeSendWhen } from '@commerce/core/returns'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import CheckoutSelect from '@/components/checkout/checkout-select'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE, ACCOUNT_LINK } from '@/lib/account-classes'
import { submitExchangeAction } from '@/lib/aftercare-actions'
import { CK_BUTTON_PRIMARY } from '@/lib/checkout-classes'
import { canSwapTo, pickedVariant } from '@/lib/swap-choice'
import AccountError from './account-error'
import AftercareHead from './aftercare-head'
import ChoiceRow from './choice-row'
import ItemPicture from './item-picture'
import SendBackFields, { type OrderAddress, type SendBack } from './send-back-fields'
import SwapPicker from './swap-picker'

export type ExchangeLine = {
  lineId: string
  title: string
  variantTitle: string | null
  imageUrl: string | null
  pricePaise: number
  returnable: number
  productHref: string | null
  options: string[]
  variants: SwapVariant[]
}

type ExchangeFormProps = {
  orderNumber: number
  intro: string
  lines: ExchangeLine[]
  feePaise: number
  sendWhen: ExchangeSendWhen
  holdDays: number
  original: OrderAddress | null
  saved: SavedAddress[]
  /** The return form, while a return is still allowed. */
  returnHref: string | null
}

const copy = aftercareContent.exchange
const currentValues = (l: ExchangeLine) => l.variants.find((v) => v.current)?.values ?? []

/** "Exchange an item": the item, the new size, where and how it is picked up, and what it costs. */
export default function ExchangeForm({
  orderNumber,
  intro,
  lines,
  feePaise,
  sendWhen,
  holdDays,
  original,
  saved,
  returnHref,
}: ExchangeFormProps) {
  // Hooks
  const router = useRouter()
  const [pending, start] = useTransition()
  const [lineId, setLineId] = useState(lines[0]?.lineId ?? '')
  const [quantity, setQuantity] = useState(1)
  const [picked, setPicked] = useState<string[]>(() => (lines[0] ? currentValues(lines[0]) : []))
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [back, setBack] = useState<SendBack>({ pickup: 'courier', addressId: null })
  const [error, setError] = useState<string | null>(null)
  const [soldOut, setSoldOut] = useState<string | null>(null)

  // Helpers
  const line = lines.find((l) => l.lineId === lineId)
  const wanted = line ? pickedVariant(line.variants, picked) : null
  const ready = canSwapTo(wanted, gone)

  // Event handlers
  const handleLine = (l: ExchangeLine) => {
    setLineId(l.lineId)
    setPicked(currentValues(l))
    setQuantity(1)
  }
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!line || !canSwapTo(wanted, gone)) return
    setError(null)
    setSoldOut(null)
    start(async () => {
      const r = await submitExchangeAction({
        orderNumber,
        orderLineId: line.lineId,
        quantity,
        variantId: wanted.variantId,
        wantedPickup: back.pickup,
        addressId: back.addressId,
      })
      if (!r) return
      if (r.soldOut) {
        setSoldOut(r.soldOut)
        setGone(new Set([...gone, wanted.variantId]))
        setPicked(currentValues(line))
        router.refresh()
        window.scrollTo({ top: 0 })
      } else setError(r.error)
    })
  }

  // Early returns
  if (!line) return null

  // Render logic
  const money = [
    [copy.difference, formatPaise(0)],
    [copy.fee, feePaise > 0 ? formatPaise(feePaise) : copy.free],
  ]

  return (
    <form onSubmit={handleSubmit} className="flex max-w-[40rem] flex-col gap-4 sm:gap-6">
      <AftercareHead orderNumber={orderNumber} title={copy.title} intro={intro} />
      {soldOut ? (
        <div
          className="flex flex-col gap-0.5 rounded-ck border border-ck-danger bg-ck-danger-soft px-4 py-3"
          role="alert"
        >
          <p className="text-[0.9375rem] font-medium text-ck-danger">
            {copy.soldOutTitle(soldOut)}
          </p>
          <p className="text-[0.875rem] text-ck-muted">{copy.soldOutBody}</p>
          {returnHref ? (
            <Link href={returnHref} className={`${ACCOUNT_LINK} self-start underline!`}>
              {copy.moneyInstead}
            </Link>
          ) : null}
        </div>
      ) : null}

      <fieldset className={ACCOUNT_CARD}>
        <legend className="sr-only">{copy.sendBack}</legend>
        <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
          {copy.sendBack}
        </p>
        {lines.length > 1 ? (
          lines.map((l) => (
            <ChoiceRow
              key={l.lineId}
              name="item"
              label={l.title}
              hint={[l.variantTitle, formatPaise(l.pricePaise)].filter(Boolean).join(' · ')}
              picture={<ItemPicture src={l.imageUrl} />}
              checked={l.lineId === lineId}
              disabled={pending}
              onPick={() => handleLine(l)}
            />
          ))
        ) : (
          <div className="flex items-center gap-3">
            <ItemPicture src={line.imageUrl} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[0.9375rem]">{line.title}</span>
              <span className="text-[0.8125rem] text-ck-muted">
                {[line.variantTitle, formatPaise(line.pricePaise)].filter(Boolean).join(' · ')}
              </span>
            </div>
          </div>
        )}
        {line.returnable > 1 ? (
          <CheckoutSelect
            id="exchange-quantity"
            label={copy.howMany}
            value={String(quantity)}
            options={Array.from({ length: line.returnable }, (_, i) => {
              const n = String(i + 1)
              return [n, n] as const
            })}
            onChange={(v) => setQuantity(Number(v))}
          />
        ) : null}
      </fieldset>

      {returnHref ? (
        <fieldset className={ACCOUNT_CARD}>
          <legend className="sr-only">{copy.outcome}</legend>
          <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
            {copy.outcome}
          </p>
          <div className="flex flex-col gap-2">
            <ChoiceRow
              name="outcome"
              label={copy.swap}
              hint={copy.swapHint}
              checked
              disabled={pending}
              onPick={() => undefined}
            />
            <ChoiceRow
              name="outcome"
              label={copy.money}
              hint={copy.moneyHint}
              checked={false}
              disabled={pending}
              onPick={() => router.push(returnHref)}
            />
          </div>
        </fieldset>
      ) : null}

      <SwapPicker
        options={line.options}
        variants={line.variants}
        picked={picked}
        gone={gone}
        disabled={pending}
        productHref={line.productHref}
        onPick={setPicked}
      />
      <SendBackFields
        original={original}
        saved={saved}
        value={back}
        disabled={pending}
        onChange={setBack}
      />

      <section className={ACCOUNT_CARD} aria-labelledby="exchange-pay">
        <h2 id="exchange-pay" className={ACCOUNT_CARD_TITLE}>
          {copy.pay}
        </h2>
        <dl className="flex flex-col gap-2.5 text-[0.9375rem]">
          {money.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 text-ck-muted">
              <dt>{label}</dt>
              <dd className="text-ck-ink tabular-nums">{value}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-ck-line pt-3 font-medium">
            <dt>{copy.total}</dt>
            <dd className="tabular-nums">{formatPaise(feePaise)}</dd>
          </div>
        </dl>
        {feePaise > 0 ? <p className="text-[0.8125rem] text-ck-muted">{copy.feeNote}</p> : null}
      </section>

      <p className="text-[0.9375rem] text-ck-muted">
        {copy.later[sendWhen]}
        {ready ? ` ${copy.kept(wanted.title, holdDays)}` : ''}
      </p>
      <AccountError message={error} />
      <button
        type="submit"
        className={CK_BUTTON_PRIMARY}
        disabled={pending || !ready}
        aria-busy={pending || undefined}
        aria-describedby={ready ? undefined : 'exchange-pick-first'}
      >
        {pending ? (
          <CheckoutIcon name="spinner" className="size-4 animate-spin motion-reduce:animate-none" />
        ) : null}
        {pending ? copy.submitting : copy.submit}
      </button>
      {ready ? null : (
        <p id="exchange-pick-first" className="text-[0.8125rem] text-ck-muted">
          {copy.pickFirst}
        </p>
      )}
    </form>
  )
}
