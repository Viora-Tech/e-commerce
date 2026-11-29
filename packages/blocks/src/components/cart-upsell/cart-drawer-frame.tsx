'use client'

import type { ReactNode } from 'react'
import { drawerStyleVars } from './cart-upsell-styles'
import type { DrawerLook, DrawerTheme } from './cart-upsell-types'

type CartDrawerFrameProps = {
  look: DrawerLook
  /** Slid in; false while it slides in or out. */
  visible: boolean
  /** The editor's preview: fills its box (absolute) instead of the screen (fixed). */
  framed?: boolean | undefined
  onBackdrop?: (() => void) | undefined
  /** Upsells beside the panel on wide screens (`CartDrawerSide`). */
  side?: ReactNode
  /** The store theme's colours, when read on the server. */
  theme?: DrawerTheme | null | undefined
  children: ReactNode
}

/**
 * The dimmed page and the panel: attached to the left or right edge, or floating with a gap and
 * rounded corners, at the merchant's width (full width on phones). No backdrop blur: a blur
 * behind a fixed overlay costs every frame (docs/conventions.md, Smooth UI).
 */
export default function CartDrawerFrame({
  look,
  visible,
  framed,
  onBackdrop,
  side,
  theme,
  children,
}: CartDrawerFrameProps) {
  // Render logic
  const left = look.settings.position === 'left'
  const floating = look.settings.style === 'floating'
  const hidden = left ? '-translate-x-[105%]' : 'translate-x-[105%]'
  const place = floating
    ? `top-3 bottom-3 ${left ? 'left-3' : 'right-3'}`
    : `top-0 bottom-0 ${left ? 'left-0' : 'right-0'}`

  return (
    <div
      className={`${framed ? 'absolute' : 'fixed'} inset-0 z-[2147483000]`}
      style={drawerStyleVars(look, theme)}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className={`absolute inset-0 m-0 block size-full cursor-default border-0! bg-(--cu-overlay)! p-0! transition-opacity duration-300 ${
          visible ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onBackdrop}
      />
      <div
        className={`absolute ${place} w-[min(100%,var(--cu-width))] ${
          floating ? 'max-w-[calc(100%-1.5rem)]' : ''
        } transition-transform duration-300 ease-out ${visible ? 'translate-x-0' : hidden}`}
      >
        <div className={`size-full ${floating ? 'overflow-hidden rounded-(--cu-radius)' : ''}`}>
          {children}
        </div>
        {side ? (
          <div
            className={`absolute top-3 hidden max-h-[calc(100%-1.5rem)] lg:block ${
              left ? 'left-[calc(100%+0.75rem)]' : 'right-[calc(100%+0.75rem)]'
            }`}
          >
            {side}
          </div>
        ) : null}
      </div>
    </div>
  )
}
