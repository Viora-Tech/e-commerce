/**
 * SOURCE OF TRUTH KEYWORDS: AppSetupBar, AppSetupStep
 * WHAT:  an app's setup steps in one card (the Loyalty app's setup bar, Essential Loyalty's
 *        layout): the steps in a row, done ones ticked, then the current step's title, its help
 *        and the page's one button for it.
 * WHY:   connection apps (Snapmint, ShipGlobal) show their setup the way Loyalty does, instead of
 *        a column of numbered steps beside the form.
 * WHERE: the Overview and Connect pages of components/apps/{snapmint,shipglobal}.
 */
import { CheckIcon, CircleDashed } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import DataCard from '@/components/layout/data-card'

export type AppSetupStep = { id: string; label: string; done: boolean }

type AppSetupBarProps = {
  /** The steps list's accessible name ("Snapmint setup"). */
  label: string
  steps: AppSetupStep[]
  /** The current step's title; none on a page that only points to where setup happens. */
  title?: ReactNode
  body?: ReactNode
  /** Extra small lines under the help (a warning, a sign-up link). */
  note?: ReactNode
  /** The one button for the current step. */
  action?: ReactNode
}

export default function AppSetupBar({ label, steps, title, body, note, action }: AppSetupBarProps) {
  // Render logic
  const current = steps.find((s) => !s.done)?.id

  return (
    <DataCard>
      <div className="flex flex-col gap-4">
        <ol aria-label={label} className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {steps.map((s) => (
            <li
              key={s.id}
              aria-current={s.id === current ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 text-body',
                s.done
                  ? 'text-ink-strong'
                  : s.id === current
                    ? 'text-foreground'
                    : 'text-muted-foreground',
              )}
            >
              {s.done ? (
                <span className="flex size-5 items-center justify-center rounded-full bg-success text-success-foreground">
                  <CheckIcon className="size-3" />
                </span>
              ) : (
                <CircleDashed className="size-5" />
              )}
              <span className={cn(s.id === current && 'font-medium')}>{s.label}</span>
            </li>
          ))}
        </ol>
        {title || body || action ? (
          <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              {title ? (
                <span className="text-body font-semibold text-ink-strong">{title}</span>
              ) : null}
              {body ? <p className="text-body text-muted-foreground">{body}</p> : null}
              {note}
            </div>
            {action ? <div className="shrink-0">{action}</div> : null}
          </div>
        ) : null}
      </div>
    </DataCard>
  )
}
