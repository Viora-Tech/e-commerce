'use client'

import { ALTERNATE_KINDS } from '@commerce/core/theme'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { TemplateRef } from './template-picker'

export type AlternateKind = (typeof ALTERNATE_KINDS)[number]

type CreateTemplateDialogProps = {
  /** The template on screen; its kind is preselected and it is the copy source. */
  current: TemplateRef
  /** Preselects a kind, e.g. when "Create template" was clicked inside a specific group. */
  initialKind?: AlternateKind | null
  /** The theme's alternates, offered under "Based on" for the chosen kind. */
  alternates: { template: string; suffix: string }[]
  busy: boolean
  onCancel: () => void
  onCreate: (kind: AlternateKind, suffix: string, basedOn: string) => void
}

/** "Based on" for the kind's default template (its suffix is ''). */
const DEFAULT = 'default'

const isAlternateKind = (key: string): key is AlternateKind =>
  (ALTERNATE_KINDS as readonly string[]).includes(key)

/**
 * The name as the address it is saved under (`TEMPLATE_SUFFIX`: lowercase letters, numbers and
 * hyphens, at most 40): "QA Empty" becomes `qa-empty`. The server only takes that form, so the
 * typed name used to be sent as it was and Create stayed off without saying why.
 */
const templateSlug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')

/**
 * Creates an alternate template (`product.preorder`) as a copy of an existing one (frame 38):
 * "Create a product template", the name with what it is saved as, "Based on" (the default
 * template or one of its alternates) and where to pick it afterwards. Opened from a kind's own
 * "Create template" the kind is fixed; otherwise a "Template type" select comes first.
 */
export default function CreateTemplateDialog({
  current,
  initialKind,
  alternates,
  busy,
  onCancel,
  onCreate,
}: CreateTemplateDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.createDialog)
  const [kind, setKind] = useState<AlternateKind>(
    initialKind ?? (isAlternateKind(current.key) ? current.key : 'product'),
  )
  const [name, setName] = useState('')
  const [basedOn, setBasedOn] = useState<string>(
    current.key === kind && current.suffix ? current.suffix : DEFAULT,
  )

  // Event handlers
  const handleKind = (next: unknown) => {
    if (typeof next !== 'string' || !isAlternateKind(next)) return
    setKind(next)
    setBasedOn(DEFAULT)
  }

  // Render logic
  const suffix = templateSlug(name)
  const taken = alternates.some((a) => a.template === kind && a.suffix === suffix)
  const problem = !name.trim()
    ? null
    : !suffix
      ? copy.nameNeedsLetters
      : taken
        ? copy.nameTaken
        : null
  const valid = suffix.length > 0 && !taken
  const kinds = ALTERNATE_KINDS.map((k) => ({ value: k, label: copy.titleFor[k] }))
  const sources = [
    { value: DEFAULT, label: copy.defaultOf[kind] },
    ...alternates
      .filter((a) => a.template === kind)
      .map((a) => ({ value: a.suffix, label: `${kind}.${a.suffix}` })),
  ]

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title={copy.titleFor[kind]}
      submitLabel={copy.confirm}
      cancelLabel={copy.cancel}
      busy={busy}
      submitDisabled={!valid}
      onSubmit={() => onCreate(kind, suffix, basedOn === DEFAULT ? '' : basedOn)}
    >
      {initialKind ? null : (
        <Field>
          <FieldLabel>{copy.kind}</FieldLabel>
          <Select items={kinds} value={kind} onValueChange={handleKind}>
            <SelectTrigger className="w-full" aria-label={copy.kind}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kinds.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="template-name">{copy.name}</FieldLabel>
        <Input
          id="template-name"
          value={name}
          maxLength={40}
          placeholder={copy.namePlaceholder}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoFocus
          aria-invalid={problem ? true : undefined}
        />
        <FieldDescription>
          {copy.nameHelp(`${kind}.${suffix || copy.namePlaceholder}`)}
        </FieldDescription>
        {problem ? <FieldError>{problem}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel>{copy.basedOn}</FieldLabel>
        <Select items={sources} value={basedOn} onValueChange={(v) => setBasedOn(String(v))}>
          <SelectTrigger className="w-full" aria-label={copy.basedOn}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{copy.assignHelp[kind]}</FieldDescription>
      </Field>
    </FormDialog>
  )
}
