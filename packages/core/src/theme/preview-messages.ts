/**
 * The postMessage protocol between the admin theme editor and the storefront
 * preview it frames. The storefront announces `ready` once it has verified its
 * preview token; the editor answers with `apply` every time the draft changes and
 * whenever a `ready` arrives (a navigation inside the frame reloads the page).
 */
export const THEME_PREVIEW_PARAM = 'theme-preview'

export type ThemePreviewReady = { type: 'theme-preview:ready' }

export type ThemePreviewApply = {
  type: 'theme-preview:apply'
  /** A draft theme; the storefront validates it against ThemeSchema before painting. */
  theme: unknown
  mode: 'light' | 'dark'
}

export type ThemePreviewMessage = ThemePreviewReady | ThemePreviewApply

export function isThemePreviewMessage(data: unknown): data is ThemePreviewMessage {
  if (typeof data !== 'object' || data === null) return false
  const type = (data as { type?: unknown }).type
  return type === 'theme-preview:ready' || type === 'theme-preview:apply'
}

/**
 * The checkout editor's preview (Settings → Checkout → Customize) frames the storefront's
 * `/checkout-preview` with the same signed preview token. It answers `ready`; the editor then
 * posts the unsaved branding (and the order-notes switch) on every change. The storefront
 * validates the branding against CheckoutBrandingSchema before drawing it.
 */
export type CheckoutPreviewReady = { type: 'checkout-preview:ready' }

export type CheckoutPreviewApply = {
  type: 'checkout-preview:apply'
  branding: unknown
  orderNotes: boolean
}

export type CheckoutPreviewMessage = CheckoutPreviewReady | CheckoutPreviewApply

export function isCheckoutPreviewMessage(data: unknown): data is CheckoutPreviewMessage {
  if (typeof data !== 'object' || data === null) return false
  const type = (data as { type?: unknown }).type
  return type === 'checkout-preview:ready' || type === 'checkout-preview:apply'
}
