'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { dialogContent } from '@/data/common'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type WhatsNewDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * "What's new" in the editor, from the ⋯ menu or Ctrl K (it was in the Help popover, frame 27):
 * a plain dialog with the latest changes, newest first, the newest marked with a dark dot.
 */
export default function WhatsNewDialog({ open, onOpenChange }: WhatsNewDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.help)
  const shared = useCopy(dialogContent)

  // Render logic
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.whatsNew}</DialogTitle>
        </DialogHeader>
        <ul className="flex flex-col gap-2.5">
          {copy.news.map((item, i) => (
            <li key={item} className="flex gap-2.5 text-body text-foreground">
              <span
                aria-hidden
                className={
                  i === 0
                    ? 'mt-2 size-1.5 shrink-0 rounded-full bg-foreground'
                    : 'mt-2 size-1.5 shrink-0 rounded-full bg-border-strong'
                }
              />
              {item}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {shared.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
