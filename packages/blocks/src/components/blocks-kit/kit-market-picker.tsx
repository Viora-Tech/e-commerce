'use client'

import { type FocusEvent, type KeyboardEvent, useRef } from 'react'
import { blocksKitContent } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'
import { PICKER } from './chrome-styles'

/** A country the store sells to, as the picker lists it. */
export type MarketChoice = {
  /** ISO 3166-1 code, sent when it is picked. */
  code: string
  /** "India (INR ₹)" */
  label: string
}
/** The store's countries and the shopper's own (`loadMarkets`). */
export type StoreMarkets = { current: string; countries: MarketChoice[] }

export type KitMarketPickerProps = {
  id?: string | undefined
  resolved?: StoreMarkets | null | undefined
  /** Where the list opens: above the button (a footer) or below it (a header). */
  opens?: 'up' | 'down' | undefined
  editing?: boolean | undefined
}

const copy = blocksKitContent.market

/**
 * The country and currency picker: a button with the shopper's country that opens the store's
 * list. Picking one posts to the same address an imported theme's country form uses, so the shopper comes
 * back to the same page in that market; it works before scripts load. Nothing is drawn while the
 * store sells to one country; the editor shows it with a sample.
 */
export default function KitMarketPicker({
  id,
  resolved,
  opens = 'up',
  editing,
}: KitMarketPickerProps) {
  // Hooks
  const boxRef = useRef<HTMLDetailsElement>(null)

  // Event handlers
  const handleBlur = (event: FocusEvent<HTMLDetailsElement>) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
      event.currentTarget.open = false
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape' || !boxRef.current?.open) return
    boxRef.current.open = false
    boxRef.current.querySelector('summary')?.focus()
  }

  // Render logic
  const countries = resolved?.countries ?? []
  const shown = countries.length > 1 ? countries : editing ? [copy.sample] : []
  const current = shown.find((c) => c.code === resolved?.current) ?? shown[0]

  // Early returns
  if (!current) return null

  return (
    <details
      ref={boxRef}
      data-block-id={id}
      className={PICKER.root}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <summary
        aria-label={`${copy.label}: ${current.label}`}
        className={cx(PICKER.button, BK.focus)}
      >
        <span className="min-w-0 flex-1 truncate">{current.label}</span>
        <Icon name="chevron-down" size={12} />
      </summary>
      <form
        method="post"
        action="/theme-actions/localization"
        className={cx(PICKER.list, opens === 'down' ? PICKER.down : PICKER.up)}
      >
        {shown.map((c) => (
          <button
            key={c.code}
            type="submit"
            name="country_code"
            value={c.code}
            aria-current={c.code === current.code ? 'true' : undefined}
            className={cx(PICKER.row, BK.focus)}
          >
            {c.label}
          </button>
        ))}
      </form>
    </details>
  )
}
