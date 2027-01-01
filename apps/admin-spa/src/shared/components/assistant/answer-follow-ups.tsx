'use client'

import { CornerDownRight } from '@commerce/ui/icons'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'

type AnswerFollowUpsProps = {
  questions: string[]
  /** Tapping one asks it as the next message. */
  onPick: (question: string) => void
  /** Another answer is streaming: the buttons wait. */
  disabled: boolean
}

const DELAY = ['[animation-delay:0ms]', '[animation-delay:90ms]', '[animation-delay:180ms]']

/** Beautiful UI "Streaming Text" follow-ups (MIT, beautifului.dev): 2 or 3 next questions. */
export default function AnswerFollowUps({ questions, onPick, disabled }: AnswerFollowUpsProps) {
  // Hooks
  const copy = useCopy(assistantContent)

  // Early returns
  if (!questions.length) return null

  return (
    <div className="flex flex-col">
      <p className="text-caption font-medium text-muted-foreground">{copy.followUps.heading}</p>
      <ul className="mt-0.5 flex flex-col">
        {questions.map((question, i) => (
          <li
            key={question}
            className={`border-border border-b last:border-b-0 animate-fade-up motion-reduce:animate-none ${DELAY[i] ?? ''}`}
          >
            <button
              type="button"
              onClick={() => onPick(question)}
              disabled={disabled}
              className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-body text-foreground transition-colors duration-100 hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
            >
              <CornerDownRight
                className="size-3 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              {question}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
