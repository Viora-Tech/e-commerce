'use client'

import { AiIcon, Users } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import type { ReactNode } from 'react'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'

type PracticeCardProps = {
  /** Null while the two responses are being written. */
  scenario: { question: string; responses: readonly [string, string] } | null
  error: string | null
  busy: boolean
  onPick: (source: 'a' | 'b', answer: string) => void
  onRetry: () => void
  /** Back, Next and "Write response instead" along the bottom. */
  footer: ReactNode
}

/**
 * The card of Shopify's Practice scenarios: "Simulated customer question" in a grey bubble, then
 * Response A and Response B side by side, each a card to pick, and the footer row.
 */
export default function PracticeCard({
  scenario,
  error,
  busy,
  onPick,
  onRetry,
  footer,
}: PracticeCardProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent.practice)

  // Render logic
  const labels = [copy.responseA, copy.responseB] as const

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border surface-card p-4">
      <div className="flex items-start gap-3">
        <Users aria-hidden="true" className="mt-6 size-4 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-body text-muted-foreground">{copy.question}</span>
          {scenario ? (
            <p className="max-w-[17rem] rounded-xl bg-muted px-3 py-2 text-body text-foreground">
              {scenario.question}
            </p>
          ) : (
            <Skeleton className="h-16 w-[17rem] rounded-xl" />
          )}
        </div>
      </div>
      {error ? (
        <div className="flex flex-col items-start gap-2 rounded-lg bg-muted p-3">
          <p className="text-body text-foreground">{error}</p>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2" aria-busy={scenario === null}>
          {labels.map((label, i) => {
            const answer = scenario?.responses[i]
            return (
              <div key={label} className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden="true"
                  className="mt-6 flex size-6 shrink-0 items-center justify-center rounded-md bg-primary-soft"
                >
                  <AiIcon className="size-3.5 text-primary" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="text-body text-muted-foreground">{label}</span>
                  {answer === undefined ? (
                    <Skeleton className="h-32 w-full rounded-xl" />
                  ) : (
                    <button
                      type="button"
                      aria-label={copy.pick(label)}
                      disabled={busy}
                      onClick={() => onPick(i === 0 ? 'a' : 'b', answer)}
                      className="rounded-xl border border-border bg-background p-3 text-left text-body whitespace-pre-line text-foreground shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-ink-strong hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none disabled:opacity-60 motion-reduce:transition-none"
                    >
                      {answer}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {scenario === null && !error ? (
        <p className="text-caption text-muted-foreground" aria-live="polite">
          {copy.loading}
        </p>
      ) : null}
      <div className="flex items-center gap-2 border-t border-border pt-3">{footer}</div>
    </div>
  )
}
