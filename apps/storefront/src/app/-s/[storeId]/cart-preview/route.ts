import { settingsSecret } from '@commerce/config'
import { cartPreviewDraft, verifyOrderToken } from '@commerce/core'
import { NextResponse } from 'next/server'
import { CART_PREVIEW_COOKIE } from '@/lib/cart-upsell-request'
import { withEvlog } from '@/lib/request-log'
import { requestOrigin } from '@/lib/seo'
import { inStore } from '@/lib/store-context'

type Params = { params: Promise<{ storeId: string }> }

// A preview link is personal and short-lived: never cached.
export const dynamic = 'force-dynamic'

/**
 * The Cart drawer & upsells app's sandbox preview link (`?t=`, signed and expiring, made in
 * the app's Home): checks the token in this store, sets `wc_cart_preview` until it expires and
 * opens the home page, where this browser sees the draft drawer. Nothing is published and no
 * other shopper sees it. `?end=1` stops the preview.
 */
export const GET = withEvlog(async (request: Request, { params }: Params) => {
  const { storeId } = await params
  const url = new URL(request.url)
  const res = NextResponse.redirect(new URL('/', await requestOrigin()), 303)
  res.headers.set('cache-control', 'no-store')
  const token = url.searchParams.get('t') ?? ''
  if (url.searchParams.get('end') === '1' || !token) {
    res.cookies.delete(CART_PREVIEW_COOKIE)
    return res
  }
  const secret = settingsSecret()
  const found = await inStore(storeId, (tx) => cartPreviewDraft(tx, token, secret))
  const verified = verifyOrderToken('cart-drawer-preview', token, secret)
  const expires = verified.ok ? Number(token.split('.')[1]) : 0
  if (!found || !expires) {
    res.cookies.delete(CART_PREVIEW_COOKIE)
    return res
  }
  res.cookies.set(CART_PREVIEW_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    path: '/',
    expires: new Date(expires),
  })
  return res
})
