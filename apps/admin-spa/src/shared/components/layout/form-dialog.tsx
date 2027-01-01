'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { type FormEvent, type ReactNode, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { dialogContent } from '@/data/common'
import { useCopy } from '@/hooks/use-copy'

type FormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  submitLabel: string
  /** Before the submit label, when the action has one (a printer). */
  submitIcon?: ReactNode
  /** Defaults to the shared "Cancel". */
  cancelLabel?: string
  /** Busy state owned by the caller; a promise returned by `onSubmit` also keeps the dialog busy. */
  busy?: boolean
  /** Keeps the submit button off while the fields are not valid yet. */
  submitDisabled?: boolean
  /** Runs on submit. The caller closes the dialog (and toasts) when the work succeeds. */
  onSubmit: () => void | Promise<void>
  /** The fields, rendered between the header and the footer. */
  children: ReactNode
  /** The shell sizes: `standard` (every form) or `wide` for a dialog that needs room. */
  size?: 'standard' | 'wide'
  /** True once something was typed: Esc, the X or a click outside first ask before dropping it. */
  dirty?: boolean
  /** For dialogs rendered inside a clickable row. */
  stopPropagation?: boolean
  /** A quieter action at the far left of the footer ("Remove"). */
  secondaryAction?: ReactNode
}

/** The one form popup: a title, the fields, and a cancel + submit footer. */
export default function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  submitIcon,
  cancelLabel,
  busy = false,
  submitDisabled = false,
  onSubmit,
  children,
  size = 'standard',
  dirty = false,
  stopPropagation = false,
  secondaryAction,
}: FormDialogProps) {
  // Hooks
  const shared = useCopy(dialogContent)
  const [pending, setPending] = useState(false)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (!next && (pending || busy)) return
    onOpenChange(next)
  }
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const result = onSubmit()
    if (!(result instanceof Promise)) return
    setPending(true)
    try {
      await result
    } catch {
      // The caller reports the failure; the fields stay as typed.
    } finally {
      setPending(false)
    }
  }

  // Render logic
  const working = pending || busy
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        size={size}
        busy={working}
        dirty={dirty}
        onClick={stopPropagation ? (event) => event.stopPropagation() : undefined}
      >
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children}
          <DialogFooter>
            {secondaryAction ? <div className="flex sm:mr-auto">{secondaryAction}</div> : null}
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() => onOpenChange(false)}
            >
              {cancelLabel ?? shared.cancel}
            </Button>
            <Button type="submit" loading={working} disabled={submitDisabled}>
              {submitIcon}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
