'use client'

import { Store } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import { shopifyImportContent } from '@/data/shopify-import'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { usePathname } from '@/lib/navigation'

const connectHref = `${shopifyImportContent.base}/connect`
const editHref = `${connectHref}?edit=1`

/**
 * App header button, on every tab: a primary "Connect Shopify store" while nothing is
 * connected, then a secondary one that shows the connected domain and opens the connection form
 * to change it (`?edit=1`; a plain link to the connect page did nothing while already on it).
 */
export default function ConnectHeaderButton() {
  // Hooks
  const copy = useCopy(shopifyImportContent.connect)
  const pathname = usePathname()
  const [domain, setDomain] = useState<string | null | undefined>(undefined)

  // Re-read on every navigation, so connecting or disconnecting updates it at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(() => {
    api.shopifyImport
      .connection()
      .then((c) => setDomain(c?.shopDomain ?? null))
      .catch(() => setDomain(null))
  }, [pathname])

  // Early returns
  if (domain === undefined) return null

  return domain === null ? (
    <Button nativeButton={false} render={<Link href={connectHref} />}>
      <Store aria-hidden="true" />
      {copy.headerConnect}
    </Button>
  ) : (
    <Button variant="outline" nativeButton={false} render={<Link href={editHref} />}>
      <Store aria-hidden="true" />
      <span className="max-w-48 truncate">{domain}</span>
      <span className="text-muted-foreground">{copy.headerEdit}</span>
    </Button>
  )
}
