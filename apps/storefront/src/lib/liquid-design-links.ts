/**
 * Inspector off in Customize's canvas (`components/theme/liquid-design-mode.tsx`): links work
 * like on the store, but the frame only shows the draft theme while every page it opens carries
 * the preview token and design mode (frames never keep the preview cookie). This works out where
 * a link may go and adds those params; anywhere else (another site, checkout, the account pages,
 * which refuse framing) the click does nothing. Plain logic, no DOM.
 */
import { THEME_DESIGN_MODE_PARAM } from '@commerce/core/theme-design-mode'
import { THEME_PREVIEW_PARAM } from '@commerce/core/theme-preview'
import { isIsolatedStorePath } from './csp'

/**
 * The address a link inside the canvas opens, with the preview kept on; null when it must not
 * open in the canvas (another origin, an isolated page, a `javascript:` or same-page `#` link).
 */
export function designFrameHref(href: string, current: string, token: string): string | null {
  let to: URL
  let from: URL
  try {
    from = new URL(current)
    to = new URL(href, from)
  } catch {
    return null
  }
  if (to.origin !== from.origin) return null
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return null
  if (isIsolatedStorePath(to.pathname)) return null
  // A same-page anchor scrolls; leave it to the browser.
  if (to.pathname === from.pathname && to.search === from.search && to.hash) return null
  to.searchParams.set(THEME_PREVIEW_PARAM, token)
  to.searchParams.set(THEME_DESIGN_MODE_PARAM, '1')
  return to.toString()
}
