import 'server-only'
import type { CardProduct } from '@commerce/blocks'
import { lockedOut } from './lock-gate'
import {
  ACCESS_COOKIE,
  hasAccess,
  PREVIEW_COOKIE,
  readPreview,
  storefrontLock,
} from './storefront-gate'
import type { Suggestion } from './suggestion'

/**
 * Whether this `/api/*` request may read the catalogue. Those routes skip the proxy's password
 * page, so a locked store's products stay private here too.
 */
export async function catalogueClosed(request: Request, storeId: string): Promise<boolean> {
  const lock = await storefrontLock(storeId)
  const cookie = (name: string) =>
    request.headers
      .get('cookie')
      ?.split(/;\s*/)
      .find((c) => c.startsWith(`${name}=`))
      ?.slice(name.length + 1)
  return lockedOut(lock, {
    access: lock.enabled && hasAccess(storeId, lock.password, cookie(ACCESS_COOKIE)),
    preview: !!readPreview(storeId, cookie(PREVIEW_COOKIE)),
  })
}

/** A product as the header's lists show it; `width` picks the generated picture size. */
export const toSuggestion = (p: CardProduct, width: string): Suggestion => ({
  handle: p.handle,
  title: p.title,
  vendor: p.vendor,
  pricePaise: p.pricePaise,
  mrpPaise: p.mrpPaise,
  // A pre-order still sells past zero stock: not "Sold out" in the dropdown.
  available: p.available > 0 || Boolean(p.preorder),
  image: p.images[0]
    ? { url: p.images[0].variants?.[width]?.webp ?? p.images[0].url, alt: p.images[0].alt }
    : null,
})
