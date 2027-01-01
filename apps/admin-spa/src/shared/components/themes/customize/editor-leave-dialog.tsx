'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { useEffect, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { leavingHref } from '@/lib/leaving-href'
import { useRouter } from '@/lib/navigation'

type EditorLeaveDialogProps = {
  dirty: boolean
  /** The theme is live: saving puts the changes on the store. */
  live: boolean
  /** Saves; resolves true when it worked. */
  onSave: () => Promise<boolean>
  onDiscard: () => void | Promise<void>
}

type Busy = 'save' | 'discard' | null

/**
 * Leaving the editor with unsaved changes, Shopify's (Figma "Editor sidebars · Shopify copy",
 * frame 21): a click on a link out of the editor (the back arrow, Edit code, the admin) asks "You
 * have unsaved changes" with Discard and leave (red words), Keep editing and a dark Save and
 * leave. Closing or reloading the tab still gets the browser's own question: a page cannot draw
 * its own dialog there.
 */
export default function EditorLeaveDialog({
  dirty,
  live,
  onSave,
  onDiscard,
}: EditorLeaveDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar.leave)
  const router = useRouter()
  const [pending, setPending] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>(null)

  useEffect(() => {
    if (!dirty) return
    const onClick = (e: MouseEvent) => {
      const href = leavingHref(e)
      if (!href) return
      e.preventDefault()
      e.stopPropagation()
      setPending(href)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [dirty])

  // Event handlers
  const handleOpenChange = (open: boolean) => {
    if (!open && busy === null) setPending(null)
  }
  const handleLeave = async (how: Exclude<Busy, null>) => {
    const href = pending
    if (!href) return
    setBusy(how)
    try {
      if (how === 'save' && !(await onSave())) return
      if (how === 'discard') await onDiscard()
      setPending(null)
      router.push(href)
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  return (
    <Dialog open={pending !== null} onOpenChange={handleOpenChange} disablePointerDismissal>
      <DialogContent role="alertdialog" busy={busy !== null}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{live ? copy.bodyLive : copy.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            disabled={busy !== null}
            loading={busy === 'discard'}
            onClick={() => void handleLeave('discard')}
          >
            {copy.discard}
          </Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => setPending(null)}>
            {copy.keep}
          </Button>
          <Button
            disabled={busy !== null}
            loading={busy === 'save'}
            onClick={() => void handleLeave('save')}
          >
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
