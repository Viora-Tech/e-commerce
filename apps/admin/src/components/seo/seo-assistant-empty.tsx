'use client'

import { SEARCH_CONSOLE_APP_ID } from '@commerce/core/search-console'
import type { SeoAssistantState } from '@commerce/core/seo-assistant-service'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import SettingsCard from '@/components/settings/settings-card'
import { seoAssistantContent } from '@/data/seo-assistant'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type SeoAssistantEmptyProps = {
  state: Exclude<SeoAssistantState, 'ready'>
}

type Step = {
  id: string
  label: string
  /** done: a Done chip; now: the button that does it; waiting: a Waiting chip; later: muted. */
  status: 'done' | 'now' | 'waiting' | 'later'
  action?: { label: string; href: string }
}

/** How far along each state is: 0 nothing done, 1 app installed, 2 connected. */
const DONE = { not_installed: 0, not_connected: 1, no_data: 2 } as const

/** A step before the state's progress is done; the next one is now (the last one waits on Google). */
function statusOf(state: SeoAssistantEmptyProps['state'], index: number): Step['status'] {
  const done = DONE[state]
  if (index < done) return 'done'
  if (index > done) return 'later'
  return index === 2 ? 'waiting' : 'now'
}

/**
 * Why there are no rows yet, as Booster SEO's "Connect Google Search Console" checklist: three
 * numbered steps, each marked Done, with the button for the next one, or waiting on Google.
 */
export default function SeoAssistantEmpty({ state }: SeoAssistantEmptyProps) {
  // Hooks
  const copy = useCopy(seoAssistantContent.states)

  // Render logic
  const steps: Step[] = [
    {
      id: 'install',
      label: copy.steps.install,
      status: statusOf(state, 0),
      action: { label: copy.install, href: routes.apps.install(SEARCH_CONSOLE_APP_ID) },
    },
    {
      id: 'connect',
      label: copy.steps.connect,
      status: statusOf(state, 1),
      action: {
        label: copy.openSettings,
        href: routes.apps.page(SEARCH_CONSOLE_APP_ID, 'settings'),
      },
    },
    { id: 'data', label: copy.steps.data, status: statusOf(state, 2) },
  ]
  const heading =
    state === 'no_data'
      ? copy.noDataTitle
      : state === 'not_connected'
        ? copy.notConnectedTitle
        : copy.notInstalledTitle
  const body =
    state === 'no_data'
      ? copy.noData
      : state === 'not_connected'
        ? copy.notConnected
        : copy.notInstalled

  return (
    <SettingsCard title={heading} description={body}>
      <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {steps.map((step) => (
          <li key={step.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span
              className={
                step.status === 'later'
                  ? 'text-body text-muted-foreground'
                  : 'text-body text-foreground'
              }
            >
              {step.label}
            </span>
            {step.status === 'done' ? (
              <StatusChip tone="success">{copy.steps.done}</StatusChip>
            ) : step.status === 'waiting' ? (
              <StatusChip tone="attention">{copy.steps.waiting}</StatusChip>
            ) : step.action && step.status === 'now' ? (
              <Button size="sm" nativeButton={false} render={<Link href={step.action.href} />}>
                {step.action.label}
              </Button>
            ) : step.action ? (
              <Button size="sm" variant="outline" disabled>
                {step.action.label}
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
    </SettingsCard>
  )
}
