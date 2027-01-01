'use client'

import type { InboxSettings } from '@commerce/core/inbox'
import { AiIcon, Clock, Inbox, Pencil, Send, Store, UserRound } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import ActionMenu from '@/components/layout/action-menu'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { inboxHomeContent } from '@/data/inbox-home'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import InboxAgentCard from './inbox-agent-card'
import Section from './inbox-home-section'
import InboxMetricsPeriod from './inbox-metrics-period'
import StaffRow from './inbox-staff-row'

type InboxHomeProps = {
  settings: InboxSettings
  /** Staff show as online right now (always, or inside the business hours). */
  availableNow: boolean
  unread: number
  quickReplies: number
  /** The Metrics period, in days. */
  days: number
  metrics: {
    conversations: number
    messages: number
    medianFirstResponseMinutes: number | null
    answered: number
  }
  storefrontUrl: string
}

/**
 * Sales channels › Inbox, copied from Shopify Inbox's app home (1 Dec 2026): the slim bar with
 * "n unread messages" and ⋯, the sign-in banner, To-dos, Agent (Edit, Training, the assign picker
 * and switch), Staff rows; on the right the Active status and Metrics with its period picker.
 */
export default function InboxHome({
  settings,
  availableNow,
  unread,
  quickReplies,
  days,
  metrics,
  storefrontUrl,
}: InboxHomeProps) {
  // Hooks
  const h = useCopy(inboxHomeContent)

  // Render logic
  const todos = [
    settings.ai.voice === '' && settings.training.examples.length === 0
      ? {
          key: 'train',
          icon: AiIcon,
          ...h.todos.train,
          href: routes.salesChannels.inboxPractice(),
        }
      : null,
    settings.availability === 'always'
      ? {
          key: 'hours',
          icon: UserRound,
          ...h.todos.hours,
          href: routes.salesChannels.inboxSettings('hours'),
        }
      : null,
    quickReplies === 0
      ? {
          key: 'replies',
          icon: Send,
          ...h.todos.replies,
          href: routes.salesChannels.inboxQuickReplies(),
        }
      : null,
  ].filter((t) => t !== null)
  const hoursBadge =
    settings.availability === 'always' ? (
      <StatusChip tone="success">{h.staff.alwaysOn}</StatusChip>
    ) : availableNow ? (
      <StatusChip tone="success">{h.staff.availableNow}</StatusChip>
    ) : (
      <StatusChip>{h.staff.away}</StatusChip>
    )
  const contactBadge = settings.requireSignIn ? (
    <StatusChip>{h.staff.signInRequired}</StatusChip>
  ) : settings.contactCapture === 'off' ? (
    <StatusChip>{h.staff.contactOff}</StatusChip>
  ) : (
    <StatusChip tone="success">{h.staff.contactOn}</StatusChip>
  )
  const minutes = metrics.medianFirstResponseMinutes
  const rows = [
    { id: 'conversations', label: h.metrics.conversations, value: String(metrics.conversations) },
    { id: 'messages', label: h.metrics.messages, value: String(metrics.messages) },
    {
      id: 'first-reply',
      label: h.metrics.firstReply,
      value: minutes === null ? h.metrics.none : h.metrics.minutes(minutes),
    },
    { id: 'answered', label: h.metrics.answered, value: String(metrics.answered) },
  ]

  return (
    <>
      <MarketsTopBar
        section={{ label: h.section, href: routes.salesChannels.inbox(), icon: Inbox }}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={routes.salesChannels.inboxConversations()} />}
            >
              {h.unread(unread)}
            </Button>
            <ActionMenu
              label={h.more}
              trigger="kebab"
              items={[
                { label: h.menu.settings, href: routes.salesChannels.inboxSettings() },
                { label: h.menu.quickReplies, href: routes.salesChannels.inboxQuickReplies() },
                { label: h.menu.knowledge, href: routes.salesChannels.inboxKnowledge() },
                { label: h.menu.preview, href: storefrontUrl, newTab: true },
              ]}
            />
          </>
        }
      />
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        {settings.contactCapture === 'off' && !settings.requireSignIn ? (
          <Alert
            tone="info"
            action={
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href={routes.salesChannels.inboxSettings('contact')} />}
              >
                {h.banner.action}
              </Button>
            }
          >
            <AlertTitle>{h.banner.title}</AlertTitle>
            <AlertDescription>{h.banner.body}</AlertDescription>
          </Alert>
        ) : null}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_15rem]">
          <div className="flex min-w-0 flex-col gap-6">
            <Section id="inbox-todos" title={h.todos.title}>
              <div className="rounded-xl border border-border surface-card">
                {todos.length === 0 ? (
                  <p className="px-4 py-3 text-body text-muted-foreground">{h.todos.done}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border">
                    {todos.map((t) => {
                      const Icon = t.icon
                      return (
                        <li key={t.key} className="flex items-center gap-3 px-4 py-3">
                          <Icon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span className="flex-1 text-body text-foreground">{t.title}</span>
                          <Button
                            variant="secondary"
                            size="sm"
                            nativeButton={false}
                            render={<Link href={t.href} />}
                          >
                            {t.action}
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </Section>
            <Section
              id="inbox-agent"
              title={h.agent.title}
              actions={
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    nativeButton={false}
                    render={<Link href={routes.salesChannels.inboxAgent()} />}
                  >
                    <Pencil aria-hidden="true" />
                    {h.agent.edit}
                  </Button>
                  <ActionMenu
                    label={h.agent.training}
                    trigger="button"
                    buttonSize="sm"
                    align="end"
                    items={[
                      {
                        label: h.agent.trainingMenu.real,
                        href: routes.salesChannels.inboxConversations(),
                      },
                      {
                        label: h.agent.trainingMenu.practice,
                        href: routes.salesChannels.inboxPractice(),
                      },
                    ]}
                  />
                </>
              }
            >
              <InboxAgentCard ai={settings.ai} />
            </Section>
            <Section id="inbox-staff" title={h.staff.title}>
              <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border surface-card">
                <StaffRow
                  icon={Clock}
                  label={h.staff.hours}
                  href={routes.salesChannels.inboxSettings('hours')}
                >
                  {hoursBadge}
                </StaffRow>
                <StaffRow
                  icon={UserRound}
                  label={h.staff.contact}
                  href={routes.salesChannels.inboxSettings('contact')}
                >
                  {contactBadge}
                </StaffRow>
                <StaffRow
                  icon={Send}
                  label={h.staff.replies}
                  href={routes.salesChannels.inboxQuickReplies()}
                >
                  <span className="rounded-md bg-muted px-1.5 text-caption text-muted-foreground tabular-nums">
                    {quickReplies}
                  </span>
                </StaffRow>
              </ul>
            </Section>
          </div>
          <aside className="flex flex-col gap-4">
            <div className="flex min-h-8 items-center gap-2">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
              <span className="flex-1 text-body text-foreground">{h.status.active}</span>
              <Button
                size="sm"
                nativeButton={false}
                render={<a href={storefrontUrl} target="_blank" rel="noreferrer" />}
              >
                <Store aria-hidden="true" />
                {h.status.preview}
              </Button>
            </div>
            <hr className="border-border" />
            <section className="flex flex-col gap-2" aria-labelledby="inbox-metrics">
              <div className="flex items-center justify-between gap-2">
                <h2 id="inbox-metrics" className="text-body font-semibold text-ink-strong">
                  {h.metrics.title}
                </h2>
                <InboxMetricsPeriod days={days} />
              </div>
              <dl className="flex flex-col gap-1.5 text-body">
                {rows.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3">
                    <dt className="text-foreground">{r.label}</dt>
                    <dd className="font-medium text-ink-strong tabular-nums">{r.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </aside>
        </div>
      </div>
    </>
  )
}
