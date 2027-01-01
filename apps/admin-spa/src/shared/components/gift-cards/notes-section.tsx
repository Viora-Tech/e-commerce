'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { giftCardNoteContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import SideSection from './side-section'

type NotesSectionProps = {
  note: string | null
  /** Called with the new note (null when cleared); may save straight away or just keep it. */
  onSave: (next: string | null) => void | Promise<void>
}

/** The API keeps up to this many characters of a gift card note. */
const MAX = 1000

/** Shopify's sidebar Notes: the text (or "No notes") with a pencil that opens a dialog. */
export default function NotesSection({ note, onSave }: NotesSectionProps) {
  // Hooks
  const copy = useCopy(giftCardNoteContent)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleOpen = () => {
    setDraft(note ?? '')
    setOpen(true)
  }

  const handleSubmit = async () => {
    setBusy(true)
    try {
      await onSave(draft.trim() || null)
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SideSection
      title={copy.heading}
      action={
        <Button variant="ghost" size="icon-sm" aria-label={copy.edit} onClick={handleOpen}>
          <Pencil aria-hidden="true" />
        </Button>
      }
    >
      {note ? (
        <p className="text-body whitespace-pre-line text-foreground">{note}</p>
      ) : (
        <p className="text-body text-muted-foreground">{copy.empty}</p>
      )}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={copy.title}
        submitLabel={copy.done}
        cancelLabel={copy.cancel}
        busy={busy}
        submitDisabled={draft.trim() === (note ?? '').trim()}
        onSubmit={handleSubmit}
      >
        <div className="flex flex-col gap-1">
          <Textarea
            aria-label={copy.title}
            rows={3}
            maxLength={MAX}
            value={draft}
            placeholder={copy.placeholder}
            onChange={(e) => setDraft(e.target.value)}
          />
          <span className="self-end text-caption text-muted-foreground tabular-nums">
            {copy.counter(draft.length, MAX)}
          </span>
        </div>
      </FormDialog>
    </SideSection>
  )
}
