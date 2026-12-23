'use client'

import { useId } from 'react'
import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import type { DrawerTheme } from '../cart-upsell/cart-upsell-types'
import BreakAddons from './break-addons'
import BreakGift from './break-gift'
import { breakStyleVars, CARD } from './break-styles'
import type { BreakLook, BreakProduct, QuantityBreakDeal } from './break-types'
import QuantityBreakCard from './quantity-break-card'
import QuantityBreakItems from './quantity-break-items'
import { type BreakActions, useBreakCards } from './use-break-cards'

type QuantityBreakCardsProps = {
  deal: QuantityBreakDeal
  product: BreakProduct
  look: BreakLook
  /** An imported theme's colours; left out, the page's theme variables. */
  theme?: DrawerTheme | null | undefined
  /** Left out in the editor and the admin's preview: the cards show and nothing is sold. */
  actions?: BreakActions | undefined
}

/**
 * The Quantity breaks cards above a product's buy button: one radio card per tier with its price
 * for that many, the usual price struck through and the saving; the picked tier also asks for each
 * item's size and colour. The buy buttons read the pick (`break-selection.ts`) and add exactly it.
 * Every amount is `tierAmount`'s, which the cart and checkout charge by.
 */
export default function QuantityBreakCards({
  deal,
  product,
  look,
  theme,
  actions,
}: QuantityBreakCardsProps) {
  // Hooks
  const group = useId()
  const { views, shown, picks, pickable, short, setQuantity, pickOption, extras } = useBreakCards({
    deal,
    product,
    look,
    actions,
  })

  // Early returns
  if (!shown) return null

  // Render logic
  return (
    <fieldset
      className="m-0! flex w-full min-w-0 flex-col gap-3 border-0! p-0! text-left antialiased"
      style={breakStyleVars(look, theme)}
      data-quantity-breaks={deal.id}
      data-hide-stepper={look.hideStepper || undefined}
    >
      <legend className="sr-only">{look.heading || deal.title}</legend>
      {look.heading ? (
        <p
          aria-hidden="true"
          className="m-0! flex items-center gap-3 text-[0.75rem]! leading-normal! font-semibold tracking-[0.08em]! text-(--qb-ink)! uppercase before:h-px before:flex-1 before:bg-(--qb-line) after:h-px after:flex-1 after:bg-(--qb-line)"
        >
          {look.heading}
        </p>
      ) : null}
      {views.map((v) => {
        const picked = v.quantity === shown.quantity
        const gift = extras.giftView(v.quantity)
        const tag = gift && !gift.out ? deal.extras?.giftTag || copy.gift.tag : null
        return (
          <QuantityBreakCard
            key={v.quantity}
            card={v}
            group={group}
            picked={picked}
            tag={tag}
            onPick={() => setQuantity(v.quantity)}
          >
            {picked && pickable && v.quantity > 1 ? (
              <QuantityBreakItems product={product} picks={picks} onOption={pickOption} />
            ) : null}
            {gift ? (
              <BreakGift gift={gift} onPick={(id) => extras.pickGift(v.quantity, id)} />
            ) : null}
            {picked && extras.nextLine ? (
              <p
                className={`mx-4! mb-3.5! rounded-[0.5rem] border border-dashed border-(--qb-muted) px-3 py-2 min-[22rem]:ml-12! ${CARD.sub}`}
              >
                {extras.nextLine}
              </p>
            ) : null}
          </QuantityBreakCard>
        )
      })}
      {extras.addons.length > 0 ? (
        <BreakAddons
          addons={extras.addons}
          title={deal.extras?.addonTitle ?? ''}
          line={deal.extras?.addonLine ?? ''}
          tag={deal.extras?.addonTag || copy.addon.tag}
          onToggle={extras.toggleAddon}
        />
      ) : null}
      {short ? (
        <p
          role="alert"
          className="m-0! text-[0.8125rem]! font-medium text-[color-mix(in_srgb,#dc2626_85%,var(--qb-ink))]!"
        >
          {copy.onlyLeftOf(short.cap ?? 0, short.title)}
        </p>
      ) : null}
    </fieldset>
  )
}
