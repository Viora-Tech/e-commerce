'use client'

import '@/styles/vendor-emi.css'
import type { ReactNode } from 'react'

type EmiPreviewFrameProps = {
  /** The product's name and price, drawn like the store's buy box above the widget. */
  title: string
  price: string
  /** The storefront's `EmiOffersBlock`. */
  children: ReactNode
}

/** The storefront's default light theme tokens the `.emi-*` styles read (`blocks/src/styles/base.css`). */
const THEME =
  '[--color-bg:#ffffff] [--color-ink:#1f1f21] [--color-surface:#f4f4f6] [--color-brand:#1f1f21] [--color-on-brand:#ffffff] [--color-line:#e5e5e5] [--color-muted:#6b6b6e] [--color-success:#1f9254] [--color-danger:#d2331f] [--font-heading:inherit]'

/**
 * A small product page surface for the storefront's EMI widget in the admin, on the store's
 * default light theme, so the banner, lines and sheet look as they do on a store with no theme
 * colours of its own.
 */
export default function EmiPreviewFrame({ title, price, children }: EmiPreviewFrameProps) {
  // Render logic
  return (
    <div
      className={`${THEME} flex flex-col gap-1 rounded-lg border border-line bg-[var(--color-bg)] p-4 text-[var(--color-ink)]`}
    >
      <span className="text-caption text-[var(--color-muted)]">{title}</span>
      <span className="text-xl font-semibold">{price}</span>
      {children}
    </div>
  )
}
