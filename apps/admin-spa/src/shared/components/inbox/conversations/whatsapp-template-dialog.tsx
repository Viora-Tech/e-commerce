'use client'

import {
  fillTemplateBody,
  type InboxTemplate,
  suggestTemplateVariables,
  templateVariableCount,
  templateVariablesComplete,
} from '@commerce/core/inbox'
import { MessageSquare } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import WhatsappBubble from '@/components/orders/whatsapp-bubble'
import { inboxConversationsContent } from '@/data/inbox-conversations'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

type WhatsappTemplateDialogProps = {
  conversationId: string
  onClose: () => void
  /** Sends the template; the body is the filled-in text the thread shows. */
  onSend: (message: { body: string; template: InboxTemplate }) => Promise<boolean>
}

type Loaded = Awaited<ReturnType<typeof api.inbox.whatsappTemplates>>
type Template = Extract<Loaded['templates'], { ok: true }>['templates'][number]

const keyOf = (t: { name: string; language: string }) => `${t.name}|${t.language}`

/**
 * Inbox, once a WhatsApp thread's 24-hour window has closed: pick one of the account's
 * approved templates, check the values Inbox filled in from the customer and their latest
 * order, see the message as the customer reads it, and send it (the outbox and worker post it).
 */
export default function WhatsappTemplateDialog({
  conversationId,
  onClose,
  onSend,
}: WhatsappTemplateDialogProps) {
  // Hooks
  const copy = useCopy(inboxConversationsContent)
  const { data, failed } = useLoad<Loaded>(() =>
    api.inbox.whatsappTemplates({ id: conversationId }),
  )
  const [key, setKey] = useState<string | null>(null)
  const [variables, setVariables] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  // Helpers
  const listOf = (): Template[] => (data?.templates.ok ? data.templates.templates : [])
  const chosenOf = () => listOf().find((t) => keyOf(t) === key) ?? null

  // Event handlers
  const handlePick = (next: string) => {
    const t = listOf().find((x) => keyOf(x) === next)
    if (!t || !data) return
    setKey(next)
    setVariables(suggestTemplateVariables(t.body, data.facts))
  }
  const handleValue = (i: number, text: string) => {
    setVariables((v) => v.map((x, j) => (j === i ? text : x)))
  }
  const handleSend = async () => {
    const chosen = chosenOf()
    if (!chosen) return
    setBusy(true)
    const sent = await onSend({
      body: fillTemplateBody(chosen.body, variables),
      template: { name: chosen.name, language: chosen.language, variables },
    })
    setBusy(false)
    if (sent) onClose()
  }

  // Render logic
  const t = copy.composer.template
  const list = listOf()
  const chosen = chosenOf()
  const problem =
    failed || (data && !data.templates.ok)
      ? data && !data.templates.ok && data.templates.reason === 'no_channel'
        ? t.noChannel
        : data && !data.templates.ok && data.templates.reason === 'error'
          ? t.error(data.templates.message ?? '')
          : failed
            ? t.error('')
            : null
      : null
  const empty = data && !problem && list.length === 0
  const notListable = data && !data.templates.ok && data.templates.reason === 'not_listable'
  const count = chosen ? templateVariableCount(chosen.body) : 0
  const complete = chosen ? templateVariablesComplete(chosen.body, variables) : false
  const items = Object.fromEntries(list.map((x) => [keyOf(x), `${x.name} (${x.language})`]))

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent busy={busy} className="sm:max-w-[40rem]">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {!data && !failed ? (
          <div className="flex flex-col gap-3" role="status" aria-label={t.loading}>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : problem ? (
          <Alert tone="danger">
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        ) : empty || notListable ? (
          <EmptyState
            icon={MessageSquare}
            heading={t.none}
            action={
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href={routes.apps.page('whatsapp', 'templates')} />}
              >
                {t.openTemplates}
              </Button>
            }
          />
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="inbox-wa-template">{t.pick}</FieldLabel>
              <Select items={items} value={key} onValueChange={(v) => v && handlePick(String(v))}>
                <SelectTrigger id="inbox-wa-template" className="w-full">
                  <SelectValue placeholder={t.pickPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {list.map((x) => (
                    <SelectItem key={keyOf(x)} value={keyOf(x)}>
                      {x.name}
                      <span className="ml-2 text-muted-foreground">
                        {x.language} · {x.category.toLowerCase()}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {chosen ? (
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel>{t.values}</FieldLabel>
                  {count === 0 ? (
                    <FieldDescription>{t.noValues}</FieldDescription>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {variables.map((v, i) => (
                        <Input
                          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are positional
                          key={i}
                          aria-label={t.valueLabel(i + 1)}
                          placeholder={t.valueLabel(i + 1)}
                          value={v}
                          onChange={(e) => handleValue(i, e.target.value)}
                        />
                      ))}
                      <FieldDescription>{t.valueHelp}</FieldDescription>
                    </div>
                  )}
                </Field>
                <WhatsappBubble
                  caption={t.preview}
                  text={fillTemplateBody(chosen.body, variables)}
                />
              </div>
            ) : null}
          </FieldGroup>
        )}
        <DialogFooter>
          {chosen && !complete ? (
            <span className="mr-auto text-caption text-muted-foreground">{t.missing}</span>
          ) : null}
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t.cancel}
          </Button>
          <Button loading={busy} disabled={!chosen || !complete || busy} onClick={handleSend}>
            {t.send}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
