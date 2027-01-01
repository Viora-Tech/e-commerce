'use client'

import { CircleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/**
 * Shopify's yellow "Store access is restricted" banner, shown on Online Store pages while the
 * storefront asks for a password; Manage access opens Preferences at the password setting.
 */
export default function StoreAccessBanner() {
  // Hooks
  const copy = useCopy(onlineStoreContent.access)

  // Render logic
  return (
    <Alert
      tone="warning"
      className="items-center"
      action={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={`${routes.onlineStore.preferences()}#password`} />}
        >
          {copy.action}
        </Button>
      }
    >
      <CircleAlert aria-hidden="true" />
      <AlertDescription className="text-body text-foreground">
        <span className="font-semibold">{copy.heading}</span> {copy.body}
      </AlertDescription>
    </Alert>
  )
}
