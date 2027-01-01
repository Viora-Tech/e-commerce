'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import HealthLine from '@/components/settings/health-line'
import { storageWarningContent } from '@/data/storage-warning'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

/** Cloud providers that keep files outside the app container. */
const CLOUD = new Set(['r2', 's3'])

/** Development keeps uploads in the local folder on purpose: no read, no notice. */
const CHECKED = process.env.NODE_ENV === 'production'

/** The store's storage settings; null in development and for members who cannot read them. */
function readStorage() {
  return CHECKED ? api.store.getStorage().catch(() => null) : Promise.resolve(null)
}

/**
 * A red notice while a production store keeps uploads on the container's own disk: every
 * redeploy starts a fresh container and the files are gone (#298, #300), and the storefront
 * container cannot read the admin's disk anyway. Hidden in development, where the local
 * folder is fine, and for members who cannot read settings.
 */
export default function LocalStorageWarning() {
  // Hooks
  const copy = useCopy(storageWarningContent)
  const { data: storage } = useLoad(readStorage)

  // Early returns
  if (!storage) return null
  if (storage.settings.enabled.some((id) => CLOUD.has(id))) return null

  // Render logic
  return (
    <HealthLine
      tone="bad"
      title={copy.title}
      help={copy.body}
      action={
        <Button nativeButton={false} render={<Link href={routes.content.storage()} />}>
          {copy.action}
        </Button>
      }
    />
  )
}
