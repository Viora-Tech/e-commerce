'use client'

import { permissions } from '@commerce/core/permissions'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import { whatsappAppContent } from '@/data/whatsapp-app'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import SetupStepRow from './setup-step-row'
import { type Setup, type Templates, templatesStep } from './whatsapp-state'

type SetupChecklistCardProps = {
  setup: Setup
  templates: Templates | null
  /** Fresh template statuses after "Submit templates". */
  onTemplates: (templates: Templates) => void
}

type SubmitResults = Awaited<ReturnType<typeof api.platformApps.submitWhatsappTemplates>>

const STEP_KEYS = ['number', 'meta', 'templates'] as const

/**
 * Home's setup checklist (Figma 928:11726 "WhatsApp · Needs setup", CK's onboarding card): the
 * three steps with a progress bar, each read from the saved connection and Meta's template
 * statuses, and the one action that moves each step on.
 */
export default function SetupChecklistCard({
  setup,
  templates,
  onTemplates,
}: SetupChecklistCardProps) {
  // Hooks
  const copy = useCopy(whatsappAppContent)
  const { hasPermission } = usePermissions()
  const [submitting, setSubmitting] = useState(false)

  // Helpers
  const reportSubmit = (results: SubmitResults) => {
    const failed = results.filter((r) => !r.ok)
    const sent = results.length - failed.length
    if (sent) toast.success(copy.submit.sent(sent))
    for (const r of failed) if (!r.ok) toast.error(copy.submit.failed(r.id, r.error))
  }
  const stateLabel = (d: boolean) => (d ? copy.setup.stepDone : copy.setup.stepTodo)
  const linkButton = (href: string, label: string) => (
    <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href} />}>
      {label}
    </Button>
  )

  // Event handlers
  const handleSubmit = async () => {
    setSubmitting(true)
    try {
      reportSubmit(await api.platformApps.submitWhatsappTemplates({ ids: [...setup.required] }))
      onTemplates(await api.platformApps.whatsappTemplates())
    } catch (err) {
      toast.error(errorText(err, copy.submit.error))
    } finally {
      setSubmitting(false)
    }
  }

  // Render logic
  const words = copy.setup
  const step3 = templatesStep(setup, templates)
  const steps = [Boolean(setup.number), setup.connected, step3 === 'done']
  const done = steps.filter(Boolean).length
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const settingsHref = routes.apps.page('whatsapp', 'settings')
  const templatesHref = routes.apps.page('whatsapp', 'templates')
  const numberLabel = setup.number?.label
  const numberDetail = !setup.number
    ? words.number.todo
    : !numberLabel
      ? words.number.savedNoName
      : setup.number.verified
        ? words.number.verified(numberLabel)
        : words.number.saved(numberLabel)
  const templatesDetail = {
    done: words.templates.done,
    pending: words.templates.pending,
    rejected: words.templates.rejected,
    todo: words.templates.todo,
    unknown: setup.connected ? words.templates.unknown : words.templates.todo,
  }[step3]

  return (
    <section className="overflow-hidden rounded-lg border border-panel-border bg-card">
      <div className="flex flex-col gap-0.5 px-4 pt-3.5 pb-3">
        <h3 className="text-body font-semibold text-ink-strong">{words.title}</h3>
        <p className="text-caption text-muted-foreground">
          {words.intro} · {words.progress(done, steps.length)}
        </p>
      </div>
      <div className="flex gap-1 px-4 pb-3" aria-hidden="true">
        {steps.map((d, i) => (
          <span
            key={STEP_KEYS[i]}
            className={cn('h-1 flex-1 rounded-full', d ? 'bg-success' : 'bg-muted')}
          />
        ))}
      </div>
      <ol>
        <SetupStepRow
          title={words.number.title}
          detail={numberDetail}
          done={steps[0] ?? false}
          stateLabel={stateLabel(steps[0] ?? false)}
          action={setup.number ? undefined : linkButton(settingsHref, words.number.action)}
        />
        <SetupStepRow
          title={words.meta.title}
          detail={
            setup.connected
              ? setup.testMode
                ? words.meta.testMode
                : words.meta.done
              : words.meta.todo
          }
          done={setup.connected}
          stateLabel={stateLabel(setup.connected)}
          action={setup.connected ? undefined : linkButton(settingsHref, words.meta.action)}
        />
        <SetupStepRow
          title={words.templates.title}
          detail={templatesDetail}
          done={step3 === 'done'}
          stateLabel={stateLabel(step3 === 'done')}
          action={
            step3 === 'todo' && setup.access === 'live' && canManage ? (
              <Button
                loading={submitting}
                variant="outline"
                size="sm"
                onClick={handleSubmit}
                disabled={submitting}
              >
                {words.templates.action}
              </Button>
            ) : step3 === 'done' ? undefined : (
              linkButton(templatesHref, words.templates.manual)
            )
          }
        />
      </ol>
    </section>
  )
}
