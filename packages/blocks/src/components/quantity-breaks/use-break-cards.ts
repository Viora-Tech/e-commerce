'use client'

import { hasFixedPrice, type PresentmentLine } from '@commerce/money'
import { useEffect, useState } from 'react'
import { type BreakSelection, setBreakSelection, usePageVariant } from '../../break-selection'
import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { useFormatCart, useFormatPaise, useMarketPricing } from '../../money-format'
import { onVariantChange } from '../../product-variant-event'
import {
  type BreakLine,
  breakLines,
  itemPicks,
  overStock,
  stockLeft,
  tierLine,
  tierPrice,
  withOption,
} from './break-math'
import type {
  BreakExtrasPick,
  BreakLook,
  BreakProduct,
  BreakTier,
  QuantityBreakDeal,
} from './break-types'
import type { BreakCardView } from './quantity-break-card'
import { useBreakExtras } from './use-break-extras'

/** The storefront's actions: they take ids and counts, and the server checks the deal again. */
export type BreakActions = {
  add: (
    dealId: string,
    productId: string,
    lines: BreakLine[],
    /** The gift's colour and the ticked add-ons; the server prices them again. */
    extras?: BreakExtrasPick | null,
  ) => ReturnType<BreakSelection['add']>
  buyNow?:
    | ((
        dealId: string,
        productId: string,
        lines: BreakLine[],
        pay?: string | null,
        /** The same gift and add-ons as Add to cart, priced again on the server. */
        extras?: BreakExtrasPick | null,
      ) => ReturnType<NonNullable<BreakSelection['buyNow']>>)
    | undefined
}

type BreakCardsInput = {
  deal: QuantityBreakDeal
  product: BreakProduct
  look: BreakLook
  actions?: BreakActions | undefined
}

/**
 * What the Quantity breaks cards show and which one is picked. It follows the page's variant and
 * the stock, and tells the buy buttons the pick (`break-selection.ts`). `views` is empty where the
 * product has no card to show.
 */
export function useBreakCards({ deal, product, look, actions }: BreakCardsInput) {
  const cart = useFormatCart()
  const money = useFormatPaise()
  const market = useMarketPricing()
  const themeVariantId = usePageVariant(product.id)
  const [followed, setFollowed] = useState<string | undefined>(undefined)
  const [quantity, setQuantity] = useState(deal.defaultQuantity)
  const [chosen, setChosen] = useState<Record<number, string>>({})

  useEffect(() => onVariantChange(product.id, setFollowed), [product.id])

  // A variant with no tiers (sold out, on pre-order) keeps the page's plain buy button.
  const pageId = themeVariantId ?? followed ?? product.firstVariantId
  const onPage = pageId
    ? product.variants.find((v) => v.id === pageId)
    : product.variants.find((v) => v.purchasable)
  const page = onPage?.purchasable ? onPage : undefined
  const pickable = look.showPicker && product.options.length > 0 && product.variants.length > 1
  const picksFor = (tier: BreakTier) =>
    page ? itemPicks(product, tier.quantity, page, pickable ? chosen : {}) : []
  const left = page ? stockLeft(product, pickable, page) : 0
  const amounts = (tier: BreakTier) => {
    const picks = picksFor(tier)
    const p = tierPrice(product.id, tier, picks)
    const lines: PresentmentLine[] = picks.map((v) => ({
      variantId: v.id,
      quantity: 1,
      unitPricePaise: v.pricePaise,
      linePaise: v.pricePaise,
    }))
    const show = (paise: number) => cart.cart(paise, lines, p.grossPaise)
    const saved = look.savings === 'amount' ? money(p.savedPaise) : `${p.percent}%`
    // A market's own fixed price has no rupee price per item to show.
    const each = picks.some((v) => hasFixedPrice(market, v.id)) ? null : p.eachPaise
    return { picks, p, show, saved, each }
  }
  const viewOf = (tier: BreakTier): BreakCardView => {
    const { p, show, saved, each: one } = amounts(tier)
    const each = look.showEach && one !== null ? copy.each(money(one)) : null
    const saves = p.savedPaise > 0
    return {
      quantity: tier.quantity,
      title: tier.name || copy.tierName(tier.quantity),
      pill: saves ? copy.save(saved) : null,
      line: tierLine(tier.label, each, saves ? money(p.savedPaise) : null, copy.youSave),
      price: show(p.totalPaise),
      was: saves ? show(p.grossPaise) : null,
      badge: look.showBadge && tier.badge ? tier.badge : null,
      unavailable: left !== null && left < tier.quantity ? copy.onlyLeft(left) : null,
    }
  }

  const views = page ? deal.tiers.map(viewOf) : []
  const open = views.filter((v) => !v.unavailable)
  // The default (or last picked) tier, else the biggest one the stock still allows.
  const shown =
    open.find((v) => v.quantity === quantity) ??
    open.filter((v) => v.quantity < quantity).sort((a, b) => b.quantity - a.quantity)[0] ??
    open[0]
  const tier = deal.tiers.find((t) => t.quantity === shown?.quantity)
  const extras = useBreakExtras(deal.extras, shown?.quantity ?? null)
  const now = tier ? amounts(tier) : null
  const lines = now ? breakLines(now.picks) : []
  const short = now ? overStock(now.picks) : null
  const pickKey = JSON.stringify([
    deal.id,
    lines,
    now?.p.totalPaise,
    shown?.title,
    shown?.pill,
    shown?.price,
    extras.pick,
    short?.id,
    look.hideStepper,
    Boolean(actions),
  ])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `pickKey` stands for the pick, rebuilt each render.
  useEffect(() => {
    if (!shown || !now || !actions) {
      setBreakSelection(product.id, null)
      return
    }
    const buy = actions.buyNow
    // Ticked add-ons go in with the tier at their deal price, for Add to cart and Buy it now.
    const withAddons = now.p.totalPaise + extras.addonPaise
    setBreakSelection(product.id, {
      count: shown.quantity,
      totalPaise: withAddons,
      total: extras.addonCount > 0 ? money(withAddons) : shown.price,
      summary: copy.addon.withAddons(copy.summary(shown.title, shown.pill), extras.addonCount),
      hideStepper: look.hideStepper,
      problem: short ? copy.onlyLeftOf(short.cap ?? 0, short.title) : null,
      add: () => actions.add(deal.id, product.id, lines, extras.pick),
      buyNow: buy ? (pay) => buy(deal.id, product.id, lines, pay, extras.pick) : null,
    })
  }, [pickKey])
  useEffect(() => () => setBreakSelection(product.id, null), [product.id])

  const pickOption = (index: number, optionId: string, valueId: string) => {
    const from = now?.picks[index]
    const next = from ? withOption(product, from, optionId, valueId) : null
    if (next) setChosen((c) => ({ ...c, [index]: next.id }))
  }

  return {
    views,
    shown,
    picks: now?.picks ?? [],
    pickable,
    short,
    setQuantity,
    pickOption,
    extras,
  }
}
