'use client'

import { AiIcon, MessageSquare, Play } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/**
 * Shopify Inbox › Agent's top card, "Improve your agent with training": Real conversations opens
 * the chats the agent answered, Practice scenarios the pick-a-response trainer. The stacked
 * "Trainer" cards on the right are drawn with tokens instead of Shopify's picture.
 */
export default function AgentTrainingCard() {
  // Hooks
  const copy = useCopy(inboxAgentContent.training)

  // Render logic
  return (
    <section
      aria-labelledby="agent-training"
      className="flex items-center gap-4 rounded-xl border border-border surface-card p-4"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id="agent-training" className="text-body font-semibold text-ink-strong">
          {copy.title}
        </h2>
        <p className="text-body text-muted-foreground">{copy.body}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.salesChannels.inboxConversations()} />}
          >
            <MessageSquare aria-hidden="true" />
            {copy.real}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.salesChannels.inboxPractice()} />}
          >
            <Play aria-hidden="true" />
            {copy.practice}
          </Button>
        </div>
      </div>
      <div aria-hidden="true" className="relative hidden h-20 w-28 shrink-0 sm:block">
        <span className="absolute top-3 left-1 h-14 w-11 -rotate-12 rounded-lg bg-info-soft" />
        <span className="absolute top-3 right-1 h-14 w-11 rotate-12 rounded-lg bg-accent" />
        <span className="absolute top-1 left-1/2 flex h-16 w-[4.75rem] -translate-x-1/2 flex-col items-center justify-center gap-1 rounded-lg border border-border bg-primary-soft px-1">
          <AiIcon className="size-5 text-primary" />
          <span className="text-caption font-semibold text-primary">{copy.badge}</span>
        </span>
      </div>
    </section>
  )
}
