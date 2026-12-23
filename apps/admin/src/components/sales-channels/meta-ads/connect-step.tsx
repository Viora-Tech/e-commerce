'use client'

import { CheckIcon as Check } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'

type ConnectStepProps = {
  n: number
  stepLabel: string
  title: string
  body: ReactNode
  done: boolean
  doneLabel: string
  /** The step's button (or picker), shown while it is not done. */
  action?: ReactNode
}

/** One numbered step of "Turn on ads results" (Figma 1428:26431): a tick once done. */
export default function ConnectStep({
  n,
  stepLabel,
  title,
  body,
  done,
  doneLabel,
  action,
}: ConnectStepProps) {
  // Render logic
  return (
    <li className="flex flex-col gap-3 border-hairline border-t px-4 py-4 sm:flex-row sm:items-start">
      <span
        aria-hidden
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full border text-caption font-semibold',
          done
            ? 'border-transparent bg-success-soft text-success'
            : 'border-border text-foreground',
        )}
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-caption font-medium tracking-wide text-muted-foreground uppercase">
          {stepLabel}
        </span>
        <span className="text-body font-medium text-ink-strong">{title}</span>
        <div className="text-caption text-muted-foreground">{body}</div>
      </div>
      {done ? <StatusChip tone="success">{doneLabel}</StatusChip> : action}
    </li>
  )
}
