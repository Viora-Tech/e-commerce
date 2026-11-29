'use client'

import { ChevronLeftIcon, ChevronRightIcon, Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Label } from '@commerce/ui/shadcn/label'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from 'next/link'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import { socialContent } from '@/data/social'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { localKey, shift, startOfDay, viewRange, weekDays } from './calendar-dates'
import CalendarMonth from './calendar-month'
import CalendarWeek from './calendar-week'
import {
  CALENDAR_TONE,
  postTime,
  SOCIAL_NETWORK_ORDER,
  type SocialNetwork,
  type SocialPost,
} from './social-types'

type View = 'month' | 'week'

const LEGEND = ['published', 'scheduled', 'needs_approval', 'failed', 'draft'] as const

/** Posts of the view, in the chosen network, grouped by local day and sorted by time. */
function groupByDay(posts: SocialPost[], network: SocialNetwork | 'all') {
  const map = new Map<string, SocialPost[]>()
  for (const p of posts) {
    const at = postTime(p)
    if (!at) continue
    if (network !== 'all' && !p.targets.some((t) => t.network === network)) continue
    const key = localKey(at)
    map.set(key, [...(map.get(key) ?? []), p])
  }
  return map
}

/** "14:30", the post's time on a 24-hour clock. */
function clockOf(p: SocialPost, locale: string) {
  const at = postTime(p)
  return at
    ? new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(at)
    : ''
}

/**
 * The Calendar: Month and Week views (Predis's week cards), status colours with a legend, a
 * network filter and the best-time toggle; a click on a day plans a post for it.
 */
export default function SocialCalendarPage() {
  // Hooks
  const copy = useCopy(socialContent)
  const locale = useLocale()
  const [view, setView] = useState<View>('week')
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [network, setNetwork] = useState<SocialNetwork | 'all'>('all')
  const [best, setBest] = useState(true)
  const { data, failed, retry } = useLoad(
    () => api.social.posts({ tab: 'all', ...viewRange(view, anchor), limit: 500 }),
    [view, anchor.getTime()],
  )
  const { data: settings } = useLoad(() => api.social.settings(), [])

  // Event handlers
  const timeOf = (p: SocialPost) => clockOf(p, locale)

  // Render logic
  const c = copy.calendar
  const monthName = new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    month: 'long',
    year: 'numeric',
  }).format(anchor)
  const days = weekDays(anchor)
  const heading =
    view === 'month'
      ? monthName
      : `${days[0]?.getDate() ?? ''} - ${days[6]?.toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) ?? ''}`
  const bestNetwork = network === 'all' ? 'instagram' : network
  const bestTimes = best
    ? (settings?.networks.find((n) => n.network === bestNetwork)?.bestTimes ?? null)
    : null
  const byDay = data ? groupByDay(data, network) : new Map<string, SocialPost[]>()
  const empty = data !== null && byDay.size === 0

  return (
    <div className="flex w-full flex-col gap-5">
      <PageHeader
        title={c.title}
        summary={c.subtitle}
        actions={
          <Button
            nativeButton={false}
            render={<Link href={routes.apps.page('social', 'posts', 'new')} />}
          >
            <Plus />
            {copy.createPost}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={c.previous}
            onClick={() => setAnchor(shift(view, anchor, -1))}
          >
            <ChevronLeftIcon />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAnchor(startOfDay(new Date()))}>
            {c.today}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={c.next}
            onClick={() => setAnchor(shift(view, anchor, 1))}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <span className="text-card-title text-ink-strong">{heading}</span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <NativeSelect
            size="sm"
            aria-label={c.allNetworks}
            value={network}
            onChange={(e) => setNetwork(e.target.value as SocialNetwork | 'all')}
          >
            <NativeSelectOption value="all">{c.allNetworks}</NativeSelectOption>
            {SOCIAL_NETWORK_ORDER.map((n) => (
              <NativeSelectOption key={n} value={n}>
                {copy.networks[n]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <PillTabs
            variant="segmented"
            label={c.title}
            tabs={[
              { value: 'month' as View, label: c.month },
              { value: 'week' as View, label: c.week },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
      </div>
      {empty ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-card)]">
          <div className="flex flex-col gap-0.5">
            <span className="text-body font-medium text-foreground">
              {c.emptyTitle(view === 'month' ? monthName : heading)}
            </span>
            <span className="text-caption text-muted-foreground">{c.emptyBody}</span>
          </div>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.apps.page('social', 'automations')} />}
          >
            {c.setUpRoutine}
          </Button>
        </div>
      ) : null}
      {failed ? (
        <LoadFailedState heading={copy.failedLoad} failed={failed} onRetry={retry} />
      ) : !data ? (
        <DataCardSkeleton fields={0} lines={8} />
      ) : view === 'month' ? (
        <CalendarMonth anchor={anchor} byDay={byDay} timeOf={timeOf} />
      ) : (
        <CalendarWeek anchor={anchor} byDay={byDay} timeOf={timeOf} bestTimes={bestTimes} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap items-center gap-3">
          {LEGEND.map((s) => (
            <li key={s} className="flex items-center gap-1.5 text-caption text-muted-foreground">
              <span className={cn('size-3 rounded-sm border-l-2', CALENDAR_TONE[s])} />
              {c.legend[s]}
            </li>
          ))}
        </ul>
        {view === 'week' ? (
          <div className="flex items-center gap-2">
            <Switch id="social-best-time" checked={best} onCheckedChange={setBest} />
            <Label htmlFor="social-best-time" className="text-caption" title={c.bestTimeHelp}>
              {c.bestTime}
            </Label>
          </div>
        ) : null}
      </div>
    </div>
  )
}
