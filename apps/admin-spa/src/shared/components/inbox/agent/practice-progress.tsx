'use client'

import {
  INBOX_TRAINING_CATEGORIES,
  INBOX_TRAINING_PER_LEVEL,
  type InboxTrainingProgress,
} from '@commerce/core/inbox'
import { AiIcon } from '@commerce/ui/icons'
import { Progress } from '@commerce/ui/shadcn/progress'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'

type PracticeProgressProps = { progress: InboxTrainingProgress }

/** Shopify's order in the Training list: Sales, Store policies, Support. */
const ORDER = [...INBOX_TRAINING_CATEGORIES].reverse()

/**
 * The right column of Shopify's Practice scenarios: "Training" with picks per category (— when
 * none), then the badge, "You've started shaping your agent's voice" and the Level 1 → Level 2 bar.
 */
export default function PracticeProgress({ progress }: PracticeProgressProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent.practice)

  // Render logic
  const p = copy.progress

  return (
    <aside className="flex flex-col gap-4" aria-labelledby="practice-training">
      <section className="flex flex-col gap-1.5">
        <h2 id="practice-training" className="text-body text-muted-foreground">
          {p.title}
        </h2>
        <dl className="flex flex-col gap-1.5 text-body">
          {ORDER.map((c) => (
            <div key={c} className="flex items-center justify-between gap-3">
              <dt className="text-foreground">{copy.categories[c]}</dt>
              <dd className="font-medium text-ink-strong tabular-nums">
                {progress.counts[c] === 0 ? p.none : progress.counts[c]}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {/* The level as a round medal with its name in a pill, then the bar to the next level
          (owner, 2 Dec 2026: the squeezed "Apprentice" tile looked wrong). */}
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft ring-1 ring-primary/30"
          >
            <AiIcon className="size-5 text-primary" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="w-fit rounded-full bg-primary-soft px-2 py-0.5 text-caption font-medium text-primary">
              {p.badge}
            </span>
            <p className="text-body text-muted-foreground">{p.shaping}</p>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Progress
            value={progress.intoLevel}
            max={INBOX_TRAINING_PER_LEVEL}
            aria-label={p.bar(progress.intoLevel, INBOX_TRAINING_PER_LEVEL)}
          />
          <div className="flex justify-between text-caption">
            <span className="font-medium text-primary">{p.level(progress.level)}</span>
            <span className="text-muted-foreground">{p.level(progress.level + 1)}</span>
          </div>
        </div>
      </section>
    </aside>
  )
}
