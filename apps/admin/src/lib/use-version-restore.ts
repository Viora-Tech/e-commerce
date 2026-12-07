'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { customizeToolsContent } from '@/data/customize-tools'
import { useCopy } from '@/hooks/use-copy'
import { api } from './api-client'

/**
 * Restore for Version history: the version's pages become the drafts (nothing goes live), and
 * the toast's Undo puts the drafts back as they were (`versions.putBack`). Either way the editor
 * loads the page again (`onRestored`).
 */
export function useVersionRestore(themeId: string, onRestored: () => void) {
  const copy = useCopy(customizeToolsContent.versions)
  const [restoring, setRestoring] = useState(false)

  const restore = async (batchId: string): Promise<boolean> => {
    setRestoring(true)
    try {
      const { replaced } = await api.themes.versions.restore({ themeId, batchId })
      onRestored()
      toast.success(copy.restored, {
        action: {
          label: copy.undo,
          onClick: () => {
            api.themes.versions.putBack({ themeId, replaced }).then(
              () => {
                onRestored()
                toast.success(copy.undone)
              },
              () => toast.error(copy.restoreFailed),
            )
          },
        },
      })
      return true
    } catch {
      toast.error(copy.restoreFailed)
      return false
    } finally {
      setRestoring(false)
    }
  }

  return { restore, restoring }
}
