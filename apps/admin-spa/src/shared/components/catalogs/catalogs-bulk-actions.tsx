'use client'

import { CircleCheck, CircleDashed, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { bulkActionsContent } from '@/data/bulk-actions'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { runBatched, toastOutcome } from '@/lib/run-batched'

type CatalogsBulkActionsProps = {
  ids: string[]
  /** After a change: clear the selection and read the list again. */
  onDone: () => void
}

/** The catalog list's bulk bar: set the ticked catalogs active or draft, or delete them. */
export default function CatalogsBulkActions({ ids, onDone }: CatalogsBulkActionsProps) {
  // Hooks
  const { list: copy } = useCopy(catalogsContent)
  const shared = useCopy(bulkActionsContent)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleStatus = async (status: 'active' | 'draft') => {
    setBusy(true)
    try {
      const outcome = await runBatched(ids, (id) => api.catalogs.update({ id, status }))
      toastOutcome(outcome, shared.summary)
      onDone()
    } finally {
      setBusy(false)
    }
  }
  const handleDelete = async () => {
    const outcome = await runBatched(ids, (id) => api.catalogs.delete({ id }))
    toastOutcome(outcome, shared.summary)
    onDone()
  }

  // Render logic
  return (
    <>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => handleStatus('active')}>
        <CircleCheck aria-hidden="true" />
        {copy.setActive}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => handleStatus('draft')}>
        <CircleDashed aria-hidden="true" />
        {copy.setDraft}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => setDeleting(true)}>
        <Trash2 aria-hidden="true" />
        {copy.delete}
      </Button>
      <ConfirmDialog
        tone="destructive"
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.confirmDeleteMany.title(ids.length)}
        body={copy.confirmDeleteMany.body}
        confirmLabel={copy.confirmDeleteMany.confirm}
        cancelLabel={copy.cancel}
        onConfirm={handleDelete}
      />
    </>
  )
}
