'use client'

import { Copy } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import { whatsappAppContent } from '@/data/whatsapp-app'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import PhonePreview from './phone-preview'
import { TEMPLATE_TONE, type Template } from './whatsapp-state'

type TemplateDetailCardProps = {
  template: Template
  /** The message's name in Settings → Notifications ("Order confirmation"). */
  label: string
  /** The chat title on the phone: the number's display name, else the store's name. */
  senderName: string
  /** Whether "Not submitted" is Meta's answer (false: we could not ask). */
  statusKnown: boolean
  /** Shown when this member may submit and the saved access can. */
  onSubmit?: (() => void) | undefined
  submitting: boolean
}

/**
 * The picked template on Apps → WhatsApp → Templates (CK's template editor with its live phone
 * preview): the message on a phone with sample values, then the exact name, category, language
 * and body to submit, its values in order with an example each, Meta's status and reason, Copy
 * body and Submit to Meta.
 */
export default function TemplateDetailCard({
  template,
  label,
  senderName,
  statusKnown,
  onSubmit,
  submitting,
}: TemplateDetailCardProps) {
  // Hooks
  const appCopy = useCopy(whatsappAppContent)
  const homeCopy = useCopy(whatsappHomeContent)

  // Event handlers
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(template.body)
      toast.success(appCopy.templates.copied)
    } catch {
      toast.error(template.body)
    }
  }

  // Render logic
  const copy = appCopy.templates
  const auth = template.category === 'AUTHENTICATION'
  const params = template.examples.map((example, i) => ({ placeholder: `{{${i + 1}}}`, example }))
  const showStatus = statusKnown || template.status !== 'not_submitted'

  return (
    <DataCard
      title={label}
      subtitle={<code className="font-mono">{template.name}</code>}
      action={
        showStatus ? (
          <StatusChip tone={TEMPLATE_TONE[template.status] ?? 'neutral'}>
            {copy.status[template.status] ?? template.status}
          </StatusChip>
        ) : null
      }
      bodyClassName="flex flex-col gap-4"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={handleCopy}>
            <Copy aria-hidden="true" className="size-3.5" />
            {copy.copy}
          </Button>
          {onSubmit && !auth && template.status === 'not_submitted' ? (
            <Button loading={submitting} size="sm" onClick={onSubmit} disabled={submitting}>
              {copy.submit}
            </Button>
          ) : null}
        </>
      }
    >
      {template.rejectedReason ? (
        <p className="text-caption text-destructive">{copy.reason(template.rejectedReason)}</p>
      ) : null}
      <PhonePreview
        name={senderName}
        subtitle={homeCopy.phone.business}
        day={homeCopy.phone.today}
        messages={[template.preview]}
        label={homeCopy.templates.phone}
      />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
        <dt className="text-muted-foreground">{copy.category}</dt>
        <dd>{auth ? copy.authentication : copy.utility}</dd>
        <dt className="text-muted-foreground">{copy.language}</dt>
        <dd>{template.language}</dd>
      </dl>
      <div className="flex flex-col gap-1">
        <p className="text-caption text-muted-foreground">{copy.body}</p>
        <p className="rounded-lg bg-muted px-3 py-2 font-mono text-caption break-words whitespace-pre-wrap text-foreground">
          {template.body}
        </p>
        <p className="text-caption text-muted-foreground">
          {auth ? copy.authNote : homeCopy.templates.wording}
        </p>
      </div>
      {params.length ? (
        <div className="flex flex-col gap-1">
          <p className="text-caption text-muted-foreground">{copy.params}</p>
          <ol className="flex flex-col gap-0.5 text-caption">
            {params.map(({ placeholder, example }) => (
              <li key={placeholder} className="flex min-w-0 gap-2">
                <code className="shrink-0 font-mono text-muted-foreground">{placeholder}</code>
                <span className="min-w-0 truncate text-foreground" title={example}>
                  {example}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </DataCard>
  )
}
