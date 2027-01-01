'use client'

import type { Theme } from '@commerce/core/theme'
import { useEffect, useState } from 'react'
import SwitchRow from '@/components/fields/switch-row'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { formatPaiseWhole } from '@/lib/money'
import { routes } from '@/lib/routes'
import SettingsSegmented from './customize/settings-segmented'

type CartSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

const TYPES = ['page', 'drawer'] as const

const LINK =
  'font-medium text-foreground underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/**
 * Theme settings › Cart (Figma "Editor sidebars · Shopify copy", frame 64): what the header's bag
 * opens, the free shipping bar with the amount it counts towards (read from Shipping settings,
 * never typed here), and a note box for the order.
 */
export default function CartSettings({ theme, onChange }: CartSettingsProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.cart)
  const locale = useLocale()
  /**
   * The amount from which the store ships free (null without one), or that the Delivery options
   * app prices shipping instead, when the cart promises nothing; undefined until it is known.
   */
  const [free, setFree] = useState<{ paise: number | null; byApp: boolean } | undefined>(undefined)
  /** Settings → Checkout → Order notes; undefined until it is known. */
  const [notesKept, setNotesKept] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    let active = true
    // A member who cannot read the store's settings sees the switches without these lines.
    api.shipping.freeAbove().then(
      (found) => active && setFree(found),
      () => undefined,
    )
    api.checkoutSettings.get().then(
      ({ settings }) => active && setNotesKept(settings.orderNotes),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])

  // Helpers
  const setCart = (patch: Partial<Theme['cart']>) =>
    onChange({ ...theme, cart: { ...theme.cart, ...patch } })

  // Render logic
  const { type, freeShippingBar, orderNote = false } = theme.cart

  return (
    <>
      <SettingsSegmented
        label={copy.tap}
        value={type}
        options={TYPES.map((value) => ({ value, label: copy.types[value] }))}
        onChange={(next) => setCart({ type: next })}
      />
      <p className="text-period leading-4 text-muted-foreground">{copy.does[type]}</p>
      <SwitchRow
        label={copy.freeShippingBar}
        description={
          free === undefined ? undefined : (
            <>
              {free.byApp
                ? copy.byApp
                : free.paise === null
                  ? copy.noAmount
                  : copy.countsTowards(formatPaiseWhole(free.paise, locale))}{' '}
              <a
                href={
                  free.byApp
                    ? routes.apps.page('delivery-options')
                    : routes.settings.shipping('rates')
                }
                target="_blank"
                rel="noreferrer"
                className={LINK}
              >
                {free.byApp ? copy.deliveryOptions : copy.shippingSettings}
              </a>
            </>
          )
        }
        checked={freeShippingBar}
        onChange={(on) => setCart({ freeShippingBar: on })}
        weight="normal"
      />
      <SwitchRow
        label={copy.orderNote}
        description={
          orderNote && notesKept === false ? (
            <>
              {copy.noteNotKept}{' '}
              <a
                href={routes.settings.checkout()}
                target="_blank"
                rel="noreferrer"
                className={LINK}
              >
                {copy.checkoutSettings}
              </a>
            </>
          ) : undefined
        }
        checked={orderNote}
        onChange={(on) => setCart({ orderNote: on })}
        weight="normal"
      />
    </>
  )
}
