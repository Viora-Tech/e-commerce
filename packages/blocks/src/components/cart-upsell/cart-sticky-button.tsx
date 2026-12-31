import Icon from '../icon'
import { drawerAccent, scopedCss } from './cart-upsell-styles'
import type { DrawerTheme } from './cart-upsell-types'

export type StickyCartLook = {
  icon: 'bag' | 'basket' | 'cart'
  position: 'bottomRight' | 'bottomLeft'
  devices: 'all' | 'desktop' | 'mobile'
  showCount: boolean
  css: string
}

type CartStickyButtonProps = {
  look: StickyCartLook
  count: number
  /** The cart page (`/cart` with the market prefix): the Cart drawer opens on cart links. */
  href: string
  label: string
  /** An imported theme's colours; else our themes' CSS variables. */
  theme?: DrawerTheme | null | undefined
  /** The admin preview: drawn inside its frame, not fixed to the window. */
  preview?: boolean | undefined
}

const DEVICES = { all: 'flex', desktop: 'hidden md:flex', mobile: 'flex md:hidden' } as const

/**
 * Upcart's sticky cart: a round button fixed to a bottom corner with the cart's item count,
 * in the theme's button colours. It is a link to the cart, so the Cart drawer opens on it (and
 * without the drawer it opens the cart page).
 */
export default function CartStickyButton({
  look,
  count,
  href,
  label,
  theme,
  preview,
}: CartStickyButtonProps) {
  // Render logic
  const side = look.position === 'bottomLeft' ? 'left-4' : 'right-4'
  const own = theme ? drawerAccent(theme) : null
  const bg = own?.accent ?? 'var(--btn-bg, var(--color-brand, #16181d))'
  const ink = own?.accentText ?? 'var(--btn-text, var(--color-on-brand, #ffffff))'
  const css = scopedCss('.cu-sticky', look.css)
  return (
    <>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: scoped and cleaned by scopedCss */}
      {css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null}
      <a
        href={href}
        aria-label={label}
        className={`cu-sticky ${preview ? 'absolute' : 'fixed'} bottom-4 ${side} z-40 ${DEVICES[look.devices]} size-14 items-center justify-center rounded-full shadow-lg no-underline!`}
        style={{ background: bg, color: ink }}
      >
        {look.icon === 'basket' ? (
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true">
            <path
              d="M4 9h16l-1.5 9.5a2 2 0 0 1-2 1.5h-9a2 2 0 0 1-2-1.5L4 9Zm4 0 3-5m5 5-3-5M9 13v3m6-3v3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <Icon name={look.icon} size={24} />
        )}
        {look.showCount && count > 0 ? (
          <span
            className="absolute -top-1 -right-1 flex min-w-5 items-center justify-center rounded-full px-1 text-[0.6875rem] font-bold leading-5"
            style={{ background: ink, color: bg }}
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </a>
    </>
  )
}
