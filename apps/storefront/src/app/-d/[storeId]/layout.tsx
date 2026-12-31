import '@/app/globals.css'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import CartMotionScript from '@/components/theme/cart-motion-script'
import DocumentStyles from '@/components/theme/document-styles'
import { NONCE_HEADER } from '@/lib/csp'

type Props = { children: ReactNode }

export const metadata: Metadata = { robots: { index: false, follow: false } }

/**
 * The cart frame of a page with no React (`lib/cart-frame.ts`): a bare, see-through document the
 * Cart drawer app's drawer fills. Links in the drawer (a product, checkout) open in the page
 * around the frame, not inside it. The add-to-cart animation runs here too, so the picture can
 * fly into the drawer's new line.
 */
export default async function CartFrameLayout({ children }: Props) {
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined
  return (
    <html lang="en" className="overflow-hidden bg-transparent">
      <head>
        {/* The production build takes `globals.css` out of layouts; this links the frame's own sheet. */}
        <DocumentStyles page="cart" />
        <base target="_top" />
        <CartMotionScript nonce={nonce} />
      </head>
      <body className="m-0 overflow-hidden bg-transparent">{children}</body>
    </html>
  )
}
