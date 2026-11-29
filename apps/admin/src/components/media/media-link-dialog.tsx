'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { type FormEvent, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'

type MediaLinkDialogProps = {
  copy: {
    title: string
    body: string
    label: string
    placeholder: string
    submit: string
    cancel: string
    failed: string
  }
  onClose: () => void
  /** Does the work with the typed https link; a throw keeps the dialog open with the error. */
  onSubmit: (url: string) => Promise<void>
}

/** One https link in a dialog: Files' "Upload from URL" and a row's "Replace". */
export default function MediaLinkDialog({ copy, onClose, onSubmit }: MediaLinkDialogProps) {
  // Hooks
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const link = url.trim()
    if (!link) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(link)
      onClose()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : copy.failed)
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent busy={busy}>
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.body}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="media-link-url">{copy.label}</FieldLabel>
            <Input
              id="media-link-url"
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={copy.placeholder}
              autoComplete="off"
              autoFocus
            />
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {copy.cancel}
            </Button>
            <Button loading={busy} type="submit" disabled={busy || !url.trim()}>
              {copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
