'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'

type OpenAppLinkProps = { href: string }

/**
 * "Open app ↗" at the end of an open app embed's settings (Figma "Editor sidebars · Shopify
 * copy", frame 79): the app's own page in a new tab, so unsaved changes stay here.
 */
export default function OpenAppLink({ href }: OpenAppLinkProps) {
  // Hooks
  const copy = useCopy(customizeContent.appBlock)

  // Render logic
  return (
    <Link
      href={href}
      target="_blank"
      className={cn(
        'flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-foreground underline underline-offset-2 hover:no-underline',
        CHROME_FOCUS,
      )}
    >
      {copy.open}
      <ExternalLink aria-hidden className="size-3.5" />
    </Link>
  )
}
