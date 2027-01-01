'use client'

import type { LoginProvider } from '@commerce/core/customer-accounts'
import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import CopyField from '@/components/fields/copy-field'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import FormDialog from '@/components/layout/form-dialog'
import { customerAccountsContent, PROVIDER_COPY } from '@/data/customer-accounts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type LoginAppDialogProps = {
  provider: LoginProvider | null
  onOpenChange: (open: boolean) => void
  /** The fields each provider's app needs, from the API. */
  fields: Record<LoginProvider, { key: string; secret?: boolean; multiline?: boolean }[]>
  /** The merchant's saved app for this provider, secrets masked. */
  saved: Record<string, string> | undefined
  /** The address to add in the provider's console. */
  redirectUrl: string
  onSaved: () => void
}

/**
 * Guided setup for the merchant's own sign-in app, in a centred dialog: short steps, the one
 * address to paste into the provider's console, then the few values to copy back.
 */
export default function LoginAppDialog({
  provider,
  onOpenChange,
  fields,
  saved,
  redirectUrl,
  onSaved,
}: LoginAppDialogProps) {
  // Hooks
  const content = useCopy(customerAccountsContent)
  const providers = useCopy(PROVIDER_COPY)
  const [values, setValues] = useState<Record<string, string>>(saved ?? {})
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  // Event handlers
  const handleSave = async () => {
    if (!provider) return
    setBusy(true)
    try {
      await api.customerAccounts.saveApp({ provider, fields: values })
      toast.success(content.sheet.saved)
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(errorText(err, content.sheet.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleRemove = async () => {
    if (!provider) return
    setBusy(true)
    try {
      await api.customerAccounts.removeApp({ provider })
      toast.success(content.sheet.removed)
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(errorText(err, content.sheet.removeFailed))
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  if (!provider) return null

  // Render logic
  const text = providers[provider]
  const complete = fields[provider].every((f) => (values[f.key] ?? '').trim() !== '')

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={text.setupTitle}
      description={text.hint}
      submitLabel={busy ? content.sheet.saving : content.sheet.save}
      busy={busy}
      submitDisabled={!complete}
      onSubmit={handleSave}
      secondaryAction={
        saved ? (
          <Button type="button" variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>
            <Trash2 aria-hidden="true" />
            {content.sheet.remove}
          </Button>
        ) : null
      }
    >
      <div className="-mx-4 flex max-h-[60dvh] flex-col gap-5 overflow-y-auto px-4">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-body">
          {text.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <Field>
          <FieldLabel htmlFor="login-redirect">{content.sheet.redirectLabel}</FieldLabel>
          <CopyField id="login-redirect" value={redirectUrl} />
        </Field>
        <FieldGroup>
          {fields[provider].map((f) => {
            const label = text.fields[f.key]
            const id = `login-app-${f.key}`
            const value = values[f.key] ?? ''
            const kept = f.secret && value.startsWith('••••')
            return (
              <Field key={f.key}>
                <FieldLabel htmlFor={id}>{label?.label ?? f.key}</FieldLabel>
                {f.multiline ? (
                  <Textarea
                    id={id}
                    rows={5}
                    className="font-mono"
                    value={value}
                    onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  />
                ) : (
                  <Input
                    id={id}
                    type={f.secret && !kept ? 'password' : 'text'}
                    autoComplete="off"
                    value={value}
                    onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  />
                )}
                {kept ? (
                  <FieldDescription>{content.sheet.secretKept}</FieldDescription>
                ) : label?.help ? (
                  <FieldDescription>{label.help}</FieldDescription>
                ) : null}
              </Field>
            )
          })}
        </FieldGroup>
      </div>
      <ConfirmDialog
        tone="destructive"
        open={confirming}
        onOpenChange={setConfirming}
        title={content.sheet.removeTitle}
        body={content.sheet.removeBody}
        confirmLabel={content.sheet.remove}
        onConfirm={handleRemove}
      />
    </FormDialog>
  )
}
