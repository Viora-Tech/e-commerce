'use client'

import type { ReactNode } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { DEVICE_PX } from '@/lib/customize-zoom'

type PhoneBodyProps = {
  children: ReactNode
}

/**
 * The frame around the phone preview, Shopify's (Figma "Editor sidebars · Shopify copy", frame
 * 22): the 390 px page centred on the grey canvas in a soft light rim with rounded corners, and a
 * small "Phone · 390 px" caption under it. Rim and caption are `PHONE_CHROME` tall in all, which
 * the layout takes off the screen's height.
 */
export const PHONE_CHROME = '2.25rem'

export default function PhoneBody({ children }: PhoneBodyProps) {
  // Hooks
  const copy = useCopy(customizeContent.view)

  // Render logic
  return (
    <div className="mx-auto flex shrink-0 flex-col items-center gap-2 self-center">
      <div className="rounded-[1.75rem] bg-border p-1.5 shadow-sm">
        <div className="overflow-clip rounded-[1.375rem]">{children}</div>
      </div>
      <p className="text-xs leading-4 text-muted-foreground">
        {copy.phoneCaption(DEVICE_PX.mobile)}
      </p>
    </div>
  )
}
