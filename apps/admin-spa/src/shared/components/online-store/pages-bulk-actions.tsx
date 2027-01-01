'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { pagesListContent } from '@/data/content'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type PagesBulkActionsProps = {
  /** The ticked pages, with their handles so the home page is never deleted. */
  pages: { id: string; handle: string }[]
  /** Clears the ticks after an action ran. */
  clear: () => void
  /** The list re-reads its rows after a change. */
  onChanged: () => void
}

/**
 * Shopify's bulk bar on Pages: Make visible, Hide and Delete pages, each acting on every ticked
 * page (one call per page, as the page form saves them). Delete asks first and skips the home page.
 */
export default function PagesBulkActions({ pages, clear, onChanged }: PagesBulkActionsProps) {
  // Hooks
  const copy = useCopy(pagesListContent)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // Helpers
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      clear()
    } catch (err) {
      toast.error(errorText(err, copy.row.failed))
      throw err
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  // Event handlers
  const handleVisible = (visible: boolean) =>
    run(
      () => Promise.all(pages.map((p) => api.pages.update({ id: p.id, visible }))),
      visible ? copy.bulk.shown(pages.length) : copy.bulk.hidden(pages.length),
    ).catch(() => undefined)

  const handleDelete = () => {
    const removable = pages.filter((p) => p.handle !== 'home')
    return run(
      () => Promise.all(removable.map((p) => api.pages.delete({ id: p.id }))),
      copy.bulk.deleted(removable.length),
    )
  }

  // Render logic
  return (
    <>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => handleVisible(true)}>
        {copy.bulk.show}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => handleVisible(false)}>
        {copy.bulk.hide}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => setDeleting(true)}>
        <Trash2 aria-hidden="true" />
        {copy.bulk.delete}
      </Button>
      <ConfirmDialog
        tone="destructive"
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.bulk.deleteTitle(pages.length)}
        body={copy.bulk.deleteBody}
        confirmLabel={copy.row.deleteConfirm}
        cancelLabel={copy.row.cancel}
        onConfirm={handleDelete}
      />
    </>
  )
}
