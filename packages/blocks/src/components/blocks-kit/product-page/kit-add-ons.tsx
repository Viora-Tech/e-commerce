'use client'

import { type ChangeEvent, useEffect, useId, useState } from 'react'
import type { AccessoriesQuery } from '../../../accessory-rules'
import { kitProductContent as copy } from '../../../data/kit-added/product'
import { extrasOf, onExtrasTaken, setExtra } from '../../../product-extras'
import type { MediaImage } from '../../../types'
import { BUY } from '../../blocks-theme/blocks-pdp-styles'
import Picture from '../../picture'
import Price from '../../price'
import { ADD_ONS } from '../product-page-styles'

export type AddOnItem = {
  id: string
  title: string
  image: MediaImage | null
  variants: {
    id: string
    title: string
    pricePaise: number | null
    mrpPaise: number | null
    purchasable: boolean
  }[]
}

/** The accessories in stock that go with a product, best first. */
export type AccessoriesLoader = (query: AccessoriesQuery) => Promise<AddOnItem[]>

type KitAddOnsProps = {
  /** The page's product: what is ticked here goes into the cart with it. */
  productId: string
  heading: string
  items: AddOnItem[]
}

/** The picked choice, else the first in stock. */
const pickedOf = (item: AddOnItem, id?: string | null) =>
  item.variants.find((v) => v.id === id) ??
  item.variants.find((v) => v.purchasable) ??
  item.variants[0] ??
  null

/**
 * Accessories to tick for the product on the page. A tick adds nothing by itself: the main Add
 * to cart (and the floating one) takes the ticked ones along (`product-extras.ts`).
 */
export default function KitAddOns({ productId, heading, items }: KitAddOnsProps) {
  // Early returns
  if (items.length === 0) return null

  return (
    <div className={ADD_ONS.root}>
      {heading ? <p className={ADD_ONS.heading}>{heading}</p> : null}
      <ul className={ADD_ONS.list}>
        {items.map((item) => (
          <AddOnRow key={item.id} productId={productId} item={item} />
        ))}
      </ul>
    </div>
  )
}

const AddOnRow = ({ productId, item }: { productId: string; item: AddOnItem }) => {
  // Hooks
  const inputId = useId()
  const [variantId, setVariantId] = useState<string | null>(null)
  const [ticked, setTicked] = useState(false)
  /** Why the cart refused this one on the last add; null when it did not. */
  const [refusal, setRefusal] = useState<string | null>(null)

  // One browser-wide list of what is ticked, kept in step with this row; gone with the row.
  useEffect(() => {
    const picked = ticked ? pickedOf(item, variantId) : null
    const extra = picked && {
      productId: item.id,
      variantId: picked.id,
      pricePaise: picked.pricePaise,
    }
    setExtra(productId, item.id, extra)
    return () => setExtra(productId, item.id, null)
  }, [ticked, variantId, productId, item])
  // After an add, only what the cart refused stays ticked.
  useEffect(
    () =>
      onExtrasTaken((refused) => {
        setTicked(extrasOf(productId).some((e) => e.productId === item.id))
        setRefusal(refused.get(item.id) || null)
      }),
    [productId, item.id],
  )

  // Event handlers
  const handleTick = (event: ChangeEvent<HTMLInputElement>) => {
    setTicked(event.target.checked)
    setRefusal(null)
  }
  const handlePick = (event: ChangeEvent<HTMLSelectElement>) => {
    setVariantId(event.target.value)
    setRefusal(null)
  }

  // Early returns
  const variant = pickedOf(item, variantId)
  if (!variant) return null

  return (
    <li className={refusal ? `${ADD_ONS.row} flex-wrap` : ADD_ONS.row}>
      <label className={ADD_ONS.label} htmlFor={inputId}>
        <input
          id={inputId}
          type="checkbox"
          className={ADD_ONS.check}
          checked={ticked}
          onChange={handleTick}
        />
        {item.image ? (
          <span className={ADD_ONS.picture}>
            <Picture image={item.image} alt="" width={48} height={48} loading="lazy" sizes="3rem" />
          </span>
        ) : null}
        <span className={ADD_ONS.title}>{item.title}</span>
      </label>
      {item.variants.length > 1 ? (
        <select
          className={ADD_ONS.select}
          aria-label={item.title}
          value={variant.id}
          onChange={handlePick}
        >
          {item.variants.map((v) => (
            <option key={v.id} value={v.id} disabled={!v.purchasable}>
              {v.purchasable ? v.title : copy.gone(v.title)}
            </option>
          ))}
        </select>
      ) : null}
      <span className={ADD_ONS.price}>
        <Price
          pricePaise={variant.pricePaise}
          mrpPaise={variant.mrpPaise}
          variantId={variant.id}
          percentBadge
          showSaving={false}
        />
      </span>
      {refusal ? (
        <p className={`m-0! basis-full ${BUY.error}`} role="alert">
          {refusal}
        </p>
      ) : null}
    </li>
  )
}
