'use client'

import { agreementText, DEFAULT_SETTINGS, fileLimits } from '@commerce/plugin-forms/types'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import SettingsCard from '@/components/settings/settings-card'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'
import type { FormDraft } from './form-draft'

type FormPreviewProps = { draft: FormDraft }

/** Form › Preview: the form as the shop shows it, updating as the builder changes. Not sendable. */
export default function FormPreview({ draft }: FormPreviewProps) {
  // Hooks
  const copy = useCopy(formsContent.builder)

  // Render logic
  const p = copy.preview

  return (
    <SettingsCard title={p.title} description={p.note}>
      <div
        className="flex flex-col gap-4 rounded-lg border border-hairline bg-background p-4"
        inert
      >
        <div className="flex flex-col gap-1">
          <p className="text-section-title text-ink-strong">{draft.title || '—'}</p>
          {draft.description ? (
            <p className="whitespace-pre-line text-body text-muted-foreground">
              {draft.description}
            </p>
          ) : null}
        </div>
        {draft.fields.map((f) => {
          const id = `preview-${f.id}`
          if (f.type === 'agreement') {
            return (
              <div key={f.id} className="flex flex-col gap-1.5">
                {f.help ? <p className="text-body font-medium">{f.label}</p> : null}
                <div className="flex items-start gap-2">
                  <Checkbox id={id} className="mt-0.5" />
                  <Label htmlFor={id} className="font-normal whitespace-pre-line">
                    {agreementText(f, draft.fields, {}) || copy.fields.untitled}
                    {f.required ? <span className="text-danger"> *</span> : null}
                  </Label>
                </div>
              </div>
            )
          }
          return (
            <div key={f.id} className="flex flex-col gap-1.5">
              <Label htmlFor={id}>
                {f.label || copy.fields.untitled}
                {f.required ? <span className="text-danger"> *</span> : null}
              </Label>
              {f.type === 'textarea' ? (
                <Textarea id={id} rows={3} readOnly placeholder={f.placeholder} />
              ) : f.type === 'signature' ? (
                <div id={id} className="flex flex-col gap-2">
                  <div className="flex aspect-[3/1] items-end rounded-md border border-line p-3 text-caption text-muted-foreground">
                    {p.signHere}
                  </div>
                  <Input
                    readOnly
                    aria-label={p.fullName}
                    placeholder={f.placeholder ?? p.fullName}
                  />
                </div>
              ) : f.type === 'file' ? (
                <div
                  id={id}
                  className="rounded-md border border-dashed border-line px-3 py-4 text-caption text-muted-foreground"
                >
                  {copy.fields.fileNote(fileLimits(f).files, fileLimits(f).mb)}
                </div>
              ) : (
                <Input
                  id={id}
                  readOnly
                  placeholder={f.type === 'select' ? p.choose : f.placeholder}
                />
              )}
              {f.help ? <p className="text-caption text-muted-foreground">{f.help}</p> : null}
            </div>
          )
        })}
        <div>
          <Button type="button">
            {draft.settings.submitLabel || DEFAULT_SETTINGS.submitLabel}
          </Button>
        </div>
      </div>
    </SettingsCard>
  )
}
