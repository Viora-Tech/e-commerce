'use client'

import { useLayoutEffect } from 'react'
import { PAGE_STYLES_GROUP } from '@/lib/page-styles/link'

type PageStylesLinkProps = {
  /** The stylesheet of the page now open. */
  href: string
}

/**
 * Links a page's stylesheet and keeps it the only one at work. React never takes a stylesheet out
 * of the head nor moves it, so after home → product → back the product page's would still be last
 * and win. The ones of other pages are switched off, through `sheet.disabled`: unlike the link's
 * own `disabled`, the browser keeps the file and needs no second request.
 *
 * A client component for one more reason: Next prepares the not-found page with every page, and a
 * stylesheet linked in server code there is downloaded by every visitor.
 */
export default function PageStylesLink({ href }: PageStylesLinkProps) {
  // Hooks
  useLayoutEffect(() => {
    const links = document.querySelectorAll<HTMLLinkElement>(
      `link[rel="stylesheet"][data-precedence="${PAGE_STYLES_GROUP}"]`,
    )
    for (const link of links) {
      if (link.sheet) link.sheet.disabled = link.getAttribute('href') !== href
    }
  }, [href])

  // Render logic
  return <link rel="stylesheet" href={href} precedence={PAGE_STYLES_GROUP} />
}
