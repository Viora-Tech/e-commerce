'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { filesPageContent } from '@/data/files-page'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

type MediaFileNameProps = {
  id: string
  /** The name shown in Files now. */
  name: string
  onSaved: (name: string) => void
}

/** The Information card's Name field (Shopify): renames the file in Files; its link never changes. */
export default function MediaFileName({ id, name, onSaved }: MediaFileNameProps) {
  // Hooks
  const { detail: copy } = useCopy(filesPageContent)
  const [draft, setDraft] = useState(name)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const next = draft.trim()
    if (!next || next === name) return
    setSaving(true)
    try {
      await api.media.update({ id, name: next })
      onSaved(next)
      toast.success(copy.nameSaved)
    } catch {
      toast.error(copy.nameFailed)
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const changed = draft.trim() !== '' && draft.trim() !== name

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <Field>
        <FieldLabel htmlFor="media-file-name">{copy.name}</FieldLabel>
        <Input
          id="media-file-name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={120}
          autoComplete="off"
          disabled={saving}
        />
        <FieldDescription>{copy.nameHint}</FieldDescription>
      </Field>
      {changed ? (
        <Button type="submit" size="sm" loading={saving} className="self-end">
          {copy.saveName}
        </Button>
      ) : null}
    </form>
  )
}
