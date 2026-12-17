'use client'

import type { MouseEvent, ReactNode } from 'react'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksCartCheckoutLinkProps = {
  raised: boolean
  className?: string | undefined
  children: ReactNode
}

/**
 * The way to checkout. A discount code typed in the cart but never applied goes along
 * (`/checkout/start?discount=`), so the shopper does not arrive there without it.
 */
export default function BlocksCartCheckoutLink({
  raised,
  className = 'w-full',
  children,
}: BlocksCartCheckoutLinkProps) {
  // Event handlers
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    const field = document.querySelector<HTMLInputElement>('[data-pending-code="discount"]')
    const code = field?.value.trim()
    if (!code) return
    e.preventDefault()
    window.location.assign(`/checkout/start?discount=${encodeURIComponent(code)}`)
  }

  // Render logic
  return (
    <a
      href="/checkout/start"
      className={`${BUTTON.base} ${raised ? BUTTON.raised : BUTTON.default} ${BK.focus} ${className}`}
      data-slot="checkout"
      onClick={handleClick}
    >
      {children}
    </a>
  )
}
