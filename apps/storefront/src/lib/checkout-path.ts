import { withoutMarketSegment } from './markets'

/**
 * The locked checkout's pages: the form, payment, thank-you and balance pages under
 * `/checkout`. They draw their own frame (`components/checkout/checkout-shell.tsx`) and no
 * theme reaches them, in every market (`/us/checkout` too: the browser's path keeps the market's
 * folder, the proxy's `x-pathname` does not). Pure and browser safe: the layout and `StoreChrome`
 * both ask.
 */
export function isCheckoutPath(pathname: string): boolean {
  const path = withoutMarketSegment(pathname)
  // The admin checkout editor's preview draws the same checkout (it stays framable, see csp.ts).
  return path === '/checkout' || path.startsWith('/checkout/') || path === '/checkout-preview'
}

/**
 * The imported Shopify theme's page shell for this path, or null on a checkout page. The
 * theme's CSS would restyle the checkout, and its scripts rewrite markup before React
 * hydrates it (Zero Drift's `reveal.js` wraps every `main h1-h3` in a span), which threw
 * React hydration error #418 on `/checkout` and re-rendered the whole page.
 */
export function liquidLayoutForPath<T>(layout: T | null, pathname: string): T | null {
  return isCheckoutPath(pathname) ? null : layout
}

/**
 * Where signing in from checkout comes back to: Buy it now's checkout (`/checkout/now`, its own
 * cart) stays on it; everywhere else the ordinary `/checkout`. Pure and browser safe.
 */
export function checkoutReturnPath(pathname: string): '/checkout' | '/checkout/now' {
  const path = withoutMarketSegment(pathname).replace(/\/+$/, '')
  return path === '/checkout/now' ? '/checkout/now' : '/checkout'
}
