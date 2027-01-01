'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'

type StoreSettingFailedProps = { onRetry: () => void }

/** In place of a store setting's fields when they could not be loaded. */
export default function StoreSettingFailed({ onRetry }: StoreSettingFailedProps) {
  // Hooks
  const copy = useCopy(customizeStoreSettingsContent)

  // Render logic
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">{copy.loadFailed}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {copy.retry}
      </Button>
    </div>
  )
}
