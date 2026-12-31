'use client'

import { useEffect, useState, useTransition } from 'react'
import { cartUpsellDrawerContent } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { MUTED_TEXT, SAVE_TEXT } from './cart-upsell-styles'
import type { PostPurchaseData } from './offer-types'

type PostPurchaseOfferProps = {
  data: PostPurchaseData
  /** Adds one unit to the order; resolves with the new total, or null when it failed. */
  onAdd: (variantId: string) => Promise<number | null>
  /** Class strings of the order page's buttons, so the offer matches checkout's look. */
  buttonClass: string
}

const copy = cartUpsellDrawerContent.postPurchase

/** `12:05` minutes and seconds left. */
const left = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The order page's post-purchase offer: up to three products the shopper can add to the order
 * just placed in one tap, at the offer price, paid on delivery with the rest. The real window
 * (the server's) counts down; after it, or once packed, the offer closes. The server re-checks
 * everything and adds the line under the order's lock.
 */
export default function PostPurchaseOffer({ data, onAdd, buttonClass }: PostPurchaseOfferProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const [pending, startTransition] = useTransition()
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set(data.addedVariantIds))
  const [total, setTotal] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Event handlers
  const handleAdd = (variantId: string) =>
    startTransition(async () => {
      const next = await onAdd(variantId)
      setFailed(next === null)
      if (next === null) return
      setTotal(next)
      setAdded((s) => new Set([...s, variantId]))
    })

  // Render logic
  const remaining = new Date(data.endsAt).getTime() - now
  const open = data.open && remaining > 0

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[1rem] font-semibold">{data.title}</h2>
        <p className={`${MUTED_TEXT} m-0`}>{data.body}</p>
        {open ? (
          <p className={`${MUTED_TEXT} m-0 flex items-center gap-1 tabular-nums`}>
            <Icon name="clock" size={12} />
            {copy.endsIn(left(remaining))}
          </p>
        ) : null}
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {data.items.map((item) => {
          const v = item.variants[0]
          if (!v) return null
          const done = item.variants.some((x) => added.has(x.id))
          return (
            <li key={item.productId} className="flex items-center gap-3">
              <span className="block size-14 shrink-0 overflow-hidden rounded-lg bg-black/5">
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : null}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[0.875rem] font-medium">{item.title}</span>
                <span className="flex items-baseline gap-1.5 text-[0.8125rem] tabular-nums">
                  <span className="font-semibold">{formatPaise(v.offerPaise)}</span>
                  {v.offerPaise < v.pricePaise ? (
                    <s className={MUTED_TEXT}>{formatPaise(v.pricePaise)}</s>
                  ) : null}
                </span>
              </span>
              {done ? (
                <span className={`${SAVE_TEXT} flex items-center gap-1`}>
                  <Icon name="check" size={14} />
                  {copy.added}
                </span>
              ) : (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={!open || pending}
                  onClick={() => handleAdd(v.id)}
                >
                  {pending ? copy.adding : data.buttonText}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {total !== null ? (
        <p className={`${MUTED_TEXT} m-0`} role="status">
          {copy.newTotal(formatPaise(total))}
        </p>
      ) : null}
      {failed ? (
        <p className="m-0 text-[0.8125rem] text-(--color-danger,#b91c1c)" role="alert">
          {copy.failed}
        </p>
      ) : null}
      {!open && added.size === 0 ? <p className={`${MUTED_TEXT} m-0`}>{copy.closed}</p> : null}
    </section>
  )
}
