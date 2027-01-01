'use client'

import { AiIcon, CheckIcon, ChevronDown, CircleAlert } from '@commerce/ui/icons'
import { useState } from 'react'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'
import type { ThinkingStep } from '@/lib/assistant-ui'

type AssistantThinkingProps = {
  steps: ThinkingStep[]
  /** The answer is still streaming. */
  working: boolean
  /** Words have arrived: the trace folds away unless the merchant opened it. */
  answered: boolean
}

/**
 * Beautiful UI "Thinking", Steps variant (MIT, beautifului.dev): "Checked 3 things" above an
 * answer, one line per lookup the AI made with a spinner that turns into a tick. Open while
 * the AI works, folded once the answer arrives, and always openable again.
 */
export default function AssistantThinking({ steps, working, answered }: AssistantThinkingProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const [manual, setManual] = useState<boolean | null>(null)

  // Early returns
  if (!steps.length) return null

  // Render logic
  const expanded = manual ?? !answered
  const busy = working && steps.some((s) => s.status === 'running')

  return (
    <div className="flex w-full flex-col">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setManual(!expanded)}
        className="-mx-1.5 flex w-fit items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-100 hover:bg-muted"
      >
        <AiIcon
          className={`size-4 shrink-0 transition-colors duration-200 ${busy ? 'text-ai' : 'text-muted-foreground'}`}
          aria-hidden="true"
        />
        <span role="status" className="contents">
          {busy ? (
            <span className="bg-[linear-gradient(90deg,var(--muted-foreground)_35%,var(--foreground)_50%,var(--muted-foreground)_65%)] bg-size-[200%_100%] bg-clip-text text-body font-medium whitespace-nowrap text-transparent animate-shimmer-text motion-reduce:animate-none">
              {copy.thinking.working}
            </span>
          ) : (
            <span className="text-body font-medium whitespace-nowrap text-muted-foreground animate-in fade-in duration-300">
              {copy.thinking.done(steps.length)}
            </span>
          )}
        </span>
        <ChevronDown
          className={`size-3.5 text-muted-foreground transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      <div
        className={`grid transition-[grid-template-rows,opacity] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      >
        <div className="overflow-hidden">
          <ol className="relative mt-1 ml-[0.3125rem] flex flex-col gap-1 py-1 pl-4 before:absolute before:top-0 before:bottom-1 before:left-[0.1875rem] before:w-px before:bg-border">
            {steps.map((step) => (
              <li
                key={step.id}
                className="flex min-h-7 items-center gap-2 rounded-md px-1.5 py-0.5 animate-fade-up motion-reduce:animate-none"
              >
                {step.status === 'running' ? (
                  <span
                    className="size-3 shrink-0 animate-spin rounded-full border-[0.094rem] border-border-strong border-t-foreground motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : step.status === 'failed' ? (
                  <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                ) : (
                  <CheckIcon
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 truncate text-caption font-medium text-foreground">
                  {step.label}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
