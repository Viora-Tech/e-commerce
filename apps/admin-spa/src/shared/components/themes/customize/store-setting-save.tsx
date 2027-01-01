'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'

type StoreSettingSaveProps = {
  dirty: boolean
  busy: boolean
  /** The change cannot be saved yet (a short password, an empty name). */
  invalid: boolean
  onDiscard: () => void
  onSave: () => void
}

/**
 * Discard and Save under a changed store setting. These settings are the store's, live at once
 * and apart from the theme's Save, so nothing is written until Save here is pressed.
 */
export default function StoreSettingSave({
  dirty,
  busy,
  invalid,
  onDiscard,
  onSave,
}: StoreSettingSaveProps) {
  // Hooks
  const copy = useCopy(customizeStoreSettingsContent)

  // Early returns
  if (!dirty) return null

  // Render logic
  return (
    <div className="flex justify-end gap-2">
      <Button variant="outline" size="sm" onClick={onDiscard} disabled={busy}>
        {copy.discard}
      </Button>
      <Button size="sm" loading={busy} onClick={onSave} disabled={busy || invalid}>
        {copy.save}
      </Button>
    </div>
  )
}
