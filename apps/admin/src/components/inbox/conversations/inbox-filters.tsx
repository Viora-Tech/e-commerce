'use client'

import type { InboxView } from '@commerce/core/inbox'
import {
  AiIcon,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  EyeOff,
  type IconComponent,
  Inbox,
  Settings,
  UserRound,
  Users,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { inboxConversationsContent } from '@/data/inbox-conversations'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type InboxFiltersProps = {
  view: InboxView
  counts: Record<InboxView, number> | null
  onChange: (view: InboxView) => void
  className?: string
}

/** Shopify Inbox's rail: Open and Closed, then "Filters" (ours adds the AI's hand-offs and All). */
const MAIN: InboxView[] = ['open', 'closed']
const FILTERS: InboxView[] = ['mine', 'needs_person', 'unassigned', 'unread', 'blocked', 'all']

const ICONS: Record<InboxView, IconComponent> = {
  open: CircleDashed,
  closed: CircleCheck,
  mine: UserRound,
  needs_person: AiIcon,
  unassigned: Users,
  unread: EyeOff,
  blocked: CircleAlert,
  all: Inbox,
}

/** The inbox's left rail: the views with an icon and count each, and Settings at the bottom. */
export default function InboxFilters({ view, counts, onChange, className }: InboxFiltersProps) {
  // Hooks
  const copy = useCopy(inboxConversationsContent)

  // Helpers
  const row = (v: InboxView) => {
    const Icon = ICONS[v]
    return (
      <li key={v}>
        <button
          type="button"
          aria-current={view === v ? 'page' : undefined}
          onClick={() => onChange(v)}
          className={cn(
            'flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-body transition-[background-color,color]',
            view === v
              ? 'bg-accent font-medium text-accent-foreground'
              : 'text-foreground hover:bg-accent/60',
          )}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex-1 truncate">{copy.filters[v]}</span>
          {counts && counts[v] > 0 ? (
            <span className="text-caption tabular-nums text-muted-foreground">{counts[v]}</span>
          ) : null}
        </button>
      </li>
    )
  }

  // Render logic
  const f = copy.filters

  return (
    <nav aria-label={f.title} className={cn('flex flex-col gap-4 p-3', className)}>
      <ul className="flex flex-col gap-0.5">{MAIN.map(row)}</ul>
      <div className="flex flex-col gap-1">
        <p className="px-2.5 text-caption font-medium text-muted-foreground">{f.heading}</p>
        <ul className="flex flex-col gap-0.5">{FILTERS.map(row)}</ul>
      </div>
      <div className="mt-auto flex flex-col gap-0.5">
        <Link
          href={routes.salesChannels.inboxSettings()}
          className="flex h-8 items-center gap-2 rounded-md px-2.5 text-body text-foreground hover:bg-accent/60"
        >
          <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
          {f.settings}
        </Link>
      </div>
    </nav>
  )
}
