'use client'

import {
  AiIcon,
  ChevronRight,
  Clock,
  ExternalLink,
  type IconComponent,
  Lock,
  MessageSquare,
  Palette,
  Send,
  ShieldCheck,
  UserCog,
  UserRound,
} from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import { inboxHomeContent } from '@/data/inbox-home'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type RowKey = keyof typeof inboxHomeContent.settings.rows

type Row = { key: RowKey; icon: IconComponent; href: string; external?: boolean }

const GROUPS: { key: 'inbox' | 'chat'; rows: Row[] }[] = [
  {
    key: 'inbox',
    rows: [
      { key: 'quickReplies', icon: Send, href: routes.salesChannels.inboxQuickReplies() },
      { key: 'chat', icon: MessageSquare, href: routes.salesChannels.inboxSettings('chat') },
      { key: 'ai', icon: UserCog, href: routes.salesChannels.inboxAgent() },
      { key: 'contact', icon: UserRound, href: routes.salesChannels.inboxSettings('contact') },
    ],
  },
  {
    key: 'chat',
    rows: [
      { key: 'appearance', icon: Palette, href: routes.onlineStore.themes(), external: true },
      { key: 'hours', icon: Clock, href: routes.salesChannels.inboxSettings('hours') },
      { key: 'answers', icon: AiIcon, href: routes.salesChannels.inboxKnowledge(), external: true },
      { key: 'privacy', icon: Lock, href: routes.salesChannels.inboxSettings('privacy') },
      { key: 'blocked', icon: ShieldCheck, href: routes.salesChannels.inboxSettings('blocked') },
    ],
  },
]

/**
 * Shopify Inbox › Settings › Overview: two groups, each a heading and line on the left and a card
 * of rows on the right (icon, name, one line); rows that live on another page show ↗ instead of ›.
 */
export default function InboxSettingsOverview() {
  // Hooks
  const copy = useCopy(inboxHomeContent.settings)

  // Render logic
  return (
    <div className="flex flex-col gap-6">
      {GROUPS.map((group, index) => (
        <section
          key={group.key}
          aria-labelledby={`inbox-settings-${group.key}`}
          className={
            index > 0
              ? 'grid gap-4 border-t border-border pt-6 md:grid-cols-[15rem_minmax(0,1fr)]'
              : 'grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]'
          }
        >
          <div className="flex flex-col gap-1">
            <h2
              id={`inbox-settings-${group.key}`}
              className="text-body font-semibold text-ink-strong"
            >
              {copy.groups[group.key].title}
            </h2>
            <p className="text-body text-muted-foreground">{copy.groups[group.key].body}</p>
          </div>
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border surface-card">
            {group.rows.map((row) => {
              const Icon = row.icon
              const End = row.external ? ExternalLink : ChevronRight
              return (
                <li key={row.key}>
                  <Link
                    href={row.href}
                    className="flex items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none"
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body font-medium text-ink-strong">
                        {copy.rows[row.key].title}
                      </span>
                      <span className="text-caption text-muted-foreground">
                        {copy.rows[row.key].body}
                      </span>
                    </span>
                    <End aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
