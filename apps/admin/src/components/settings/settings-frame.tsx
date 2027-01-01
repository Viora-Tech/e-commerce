'use client'

import type { ReactNode } from 'react'
import PageBody from '@/components/layout/page-body'
import { usePathname } from '@/lib/navigation'

type SettingsFrameProps = {
  /** The phone-only settings nav (search on the home list, a back link elsewhere). */
  nav: ReactNode
  children: ReactNode
}

/**
 * Settings pages that need the whole screen: the email editor and Email branding, with their live previews
 * (owner, 22 Nov 2026: like Shopify's editor, not squeezed beside the settings menu).
 */
const FULL_WIDTH = [
  /^\/settings\/notifications\/[^/]+\/edit$/,
  /^\/settings\/notifications\/branding$/,
]

/**
 * Settings pages that lay out side-by-side cards: the plan picker's four plan cards need room so
 * the prices never wrap (owner, 2 Dec 2026: like Shopify's plan picker, which runs wider than
 * the settings column).
 */
const WIDE = [/^\/settings\/plan\/change$/]

/**
 * The settings area's frame: one centred column (the menu now lives in the sidebar, Shopify's
 * settings mode); a wide page (`WIDE`) gets the detail width, a full-width page (`FULL_WIDTH`) the
 * whole content area.
 */
export default function SettingsFrame({ nav, children }: SettingsFrameProps) {
  // Hooks
  const pathname = usePathname()

  // Early returns
  if (FULL_WIDTH.some((re) => re.test(pathname))) {
    return <PageBody className="flex flex-col gap-4">{children}</PageBody>
  }

  // Render logic
  return (
    <PageBody width={WIDE.some((re) => re.test(pathname)) ? 'detail' : 'form'}>
      {nav}
      <div className="flex w-full min-w-0 flex-col gap-6">{children}</div>
    </PageBody>
  )
}
