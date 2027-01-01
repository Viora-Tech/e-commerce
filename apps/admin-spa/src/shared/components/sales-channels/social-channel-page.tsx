'use client'

import type { SocialOverview } from '@commerce/core'
import {
  isLive,
  META_CHANNELS,
  type MetaChannel,
  needsReconnect,
  type ReadinessIssue,
  type ReadinessRule,
  type SocialChannel,
} from '@commerce/core/sales-channels'
import { PlugConnect, SocialMedia } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ChartCard from '@/components/layout/chart-card'
import PageBody from '@/components/layout/page-body'
import PillTabs from '@/components/layout/pill-tabs'
import StatStrip from '@/components/layout/stat-strip'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { metaAdsContent } from '@/data/meta-ads'
import { salesChannelsContent } from '@/data/sales-channels'
import { socialChannelContent } from '@/data/social-channel'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { chipStatus } from '@/lib/channel-status'
import { useRouter, useSearchParams } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { percent } from '@/lib/stats'
import ChannelBar from './channel-bar'
import ChannelOrdersCard from './channel-orders-card'
import ChannelStatusChip from './channel-status-chip'
import ChannelSteps from './channel-steps'
import ConnectSocialDialog from './connect-social-dialog'
import ManageChannelDialog from './manage-channel-dialog'
import MetaConnectionCard from './meta-connection-card'
import RequestDialog from './request-dialog'
import SocialIssues from './social-issues'
import WaitingSteps from './waiting-steps'

type SocialChannelPageProps = {
  data: SocialOverview & { connectNow: boolean }
  issues: ReadinessIssue[]
}

/** What each partner rejects a product for, so "Before you connect" lists only those. */
const CHANNEL_RULES: Record<SocialChannel, readonly ReadinessRule[]> = {
  instagram: ['no_images', 'no_description', 'no_category', 'no_refund_policy'],
  facebook: ['no_images', 'no_description', 'no_category', 'no_refund_policy'],
  whatsapp: ['no_images', 'no_description'],
  google: [
    'no_identifier',
    'no_images',
    'no_description',
    'no_category',
    'no_refund_policy',
    'no_shipping_policy',
  ],
}
const SYNC_POLL_MS = 3000
const isSyncing = (status: string) => status === 'syncing' || status === 'first_sync'

/**
 * Social media › Meta or Google in Shopify's channel-app layout (1 Dec 2026): the slim bar with the
 * status badge, one main action and ⋯; setup steps until it is live, the last 30 days, product
 * problems and recent orders; on the right the Meta surfaces, the connection and what it does.
 */
export default function SocialChannelPage({ data, issues }: SocialChannelPageProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(salesChannelsContent.socialPage)
  const page = useCopy(socialChannelContent)
  const info = useCopy(salesChannelsContent.social[data.channel])
  const shared = useCopy(salesChannelsContent)
  const format = useFormat()
  const [connecting, setConnecting] = useState(false)
  const [viewing, setViewing] = useState(false)
  const [managing, setManaging] = useState(false)
  const [joining, setJoining] = useState(false)
  const live = useCopy(salesChannelsContent.live)
  const { tab: adsTab } = useCopy(metaAdsContent)
  const params = useSearchParams()

  // Back from Facebook or Google: say how it went once, then drop the flag from the address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per `?connect=` value
  useEffect(() => {
    const returned = params.get('connect')
    if (!returned) return
    if (returned === 'connected') toast.success(live.returned.connected(info.name))
    else if (returned === 'failed')
      toast.error(live.returned.failed(info.name), {
        description: params.get('reason') ?? undefined,
      })
    else toast(live.returned.cancelled)
    // Drop only the flag: the Meta page keeps its `?surface=` tab.
    const url = new URL(window.location.href)
    url.searchParams.delete('connect')
    url.searchParams.delete('reason')
    router.replace(`${url.pathname}${url.search}`)
  }, [params])

  // While a sync runs in the worker, re-read the page so the bar moves to "Catalog shared" by itself.
  useEffect(() => {
    if (!isSyncing(data.state.status)) return
    const id = setInterval(() => router.refresh(), SYNC_POLL_MS)
    return () => clearInterval(id)
  }, [data.state.status, router])

  // Event handlers
  const handleSurface = (c: MetaChannel | 'ads') =>
    router.push(
      c === 'ads' ? routes.salesChannels.metaAds() : routes.salesChannels.socialChannel(c),
    )

  /** Another Meta surface is on: join its sign-in and catalog, no second Facebook login. */
  const handleJoinMeta = async () => {
    setJoining(true)
    try {
      const r = await api.salesChannels.connect({
        channel: data.channel,
        shares: ['catalog', 'prices'],
        account: null,
        catalog: 'all',
      })
      if (r.kind === 'redirect') return window.location.assign(r.url)
      toast.success(copy.meta.joined(info.name))
      router.refresh()
    } catch {
      toast.error(copy.meta.failed)
    } finally {
      setJoining(false)
    }
  }

  /** Connect, or join the Meta sign-in another surface already uses. */
  const handleConnect = () => {
    const joins = data.meta.some(
      (s) => s.channel !== data.channel && isLive(s.state) && s.state.status !== 'disconnected',
    )
    if (joins) void handleJoinMeta()
    else setConnecting(true)
  }

  // Render logic
  const { channel, state, totals } = data
  const requested = state.status === 'requested'
  const rules = CHANNEL_RULES[channel]
  const blocking = issues.filter((i) => rules.includes(i.rule))
  const name = info.name
  const aov = totals.orders > 0 ? Math.round(totals.revenuePaise / totals.orders) : 0
  const on = isLive(state) && state.status !== 'disconnected'
  // Another Meta surface is on: this one joins that sign-in and catalog in one click.
  const joinsMeta = data.meta.some(
    (s) => s.channel !== channel && isLive(s.state) && s.state.status !== 'disconnected',
  )
  const primary = requested ? (
    <Button variant="secondary" size="sm" onClick={() => setViewing(true)}>
      {shared.card.viewRequest}
    </Button>
  ) : needsReconnect(state) ? (
    <Button size="sm" onClick={() => setConnecting(true)}>
      {shared.bar.reconnect}
    </Button>
  ) : on ? (
    <Button variant="secondary" size="sm" onClick={() => setManaging(true)}>
      {live.manage}
    </Button>
  ) : (
    <Button size="sm" onClick={handleConnect} loading={joining}>
      <PlugConnect />
      {joinsMeta ? copy.meta.turnOnCta(name) : copy.connectCta(name)}
    </Button>
  )
  const steps = [
    {
      id: 'products',
      done: blocking.length === 0,
      title: page.setup.products.title,
      body: page.setup.products.body(blocking.length),
      href: routes.salesChannels.agenticReadiness(),
      action: page.setup.products.action,
    },
    {
      id: 'connect',
      done: requested,
      title: page.setup.connect.title(info.partner),
      body: requested ? page.setup.connect.done : page.setup.connect.body(info.partner),
      onSelect: requested ? () => setViewing(true) : handleConnect,
      action: requested ? shared.card.viewRequest : page.setup.connect.action,
    },
    {
      id: 'share',
      done: false,
      title: page.setup.share.title,
      body: page.setup.share.body(data.activeProducts),
    },
  ]

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: page.section, href: routes.salesChannels.social(), icon: SocialMedia }}
        current={name}
        badge={<ChannelStatusChip status={chipStatus(state)} />}
        actions={
          <>
            {primary}
            <ActionMenu
              label={page.more}
              trigger="kebab"
              items={[
                { label: page.menu.readiness, href: routes.salesChannels.agenticReadiness() },
                { label: page.menu.manage, onSelect: () => setManaging(true), hidden: !on },
                { label: page.menu.request, onSelect: () => setViewing(true), hidden: !requested },
              ]}
            />
          </>
        }
      />
      {data.meta.length > 0 ? (
        <nav
          aria-label={copy.meta.tabsLabel}
          className="mx-auto w-full max-w-[64rem] border-b border-border"
        >
          <PillTabs
            tabs={[
              ...META_CHANNELS.map((c) => ({
                value: c as MetaChannel | 'ads',
                label: shared.social[c].name,
              })),
              { value: 'ads', label: adsTab },
            ]}
            value={channel as MetaChannel | 'ads'}
            onChange={handleSurface}
          />
        </nav>
      ) : null}
      <section
        className="mx-auto flex w-full max-w-[64rem] flex-col gap-2"
        aria-labelledby="social-performance"
      >
        <h2 id="social-performance" className="text-body font-semibold text-ink-strong">
          {page.performance}
        </h2>
        <StatStrip
          tiles={[
            {
              id: 'live',
              label: copy.stats.live,
              value:
                isLive(state) && state.sync.sent != null
                  ? format.number(state.sync.sent)
                  : shared.card.none,
              note: copy.stats.liveNote(data.activeProducts),
            },
            {
              id: 'orders',
              label: copy.stats.orders(name),
              value: format.number(totals.orders),
              trend: percent(totals.orders, totals.prevOrders),
              trendNote: shared.vsLast,
            },
            {
              id: 'revenue',
              label: copy.stats.revenue(name),
              value: format.moneyWhole(totals.revenuePaise),
              trend: percent(totals.revenuePaise, totals.prevRevenuePaise),
              trendNote: shared.vsLast,
            },
            {
              id: 'aov',
              label: copy.stats.aov,
              value: totals.orders > 0 ? format.money(aov) : shared.card.none,
              note: shared.period,
            },
          ]}
        />
      </section>
      <div className="mx-auto grid w-full max-w-[64rem] gap-8 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {state.status === 'not_connected' ? null : (
            <ChannelBar
              state={state}
              name={name}
              onReconnect={() => setConnecting(true)}
              onWithdraw={() => setViewing(true)}
            />
          )}
          {requested ? (
            <WaitingSteps
              partner={info.partner}
              connectNow={data.connectNow}
              onConnect={() => setConnecting(true)}
            />
          ) : null}
          {isLive(state) ? null : (
            <ChannelSteps id="social-setup" heading={page.setup.heading(name)} steps={steps} />
          )}
          <ChartCard
            title={copy.salesHeading(name)}
            subtitle={copy.salesSub(format.moneyWhole(totals.revenuePaise))}
            periods={[
              {
                id: '30d',
                label: copy.thisPeriod,
                data: data.series.map((p) => ({
                  label: format.date(p.date),
                  value: p.paise / 100,
                })),
              },
            ]}
            seriesLabel={copy.thisPeriod}
            formatValue={(n) => format.moneyCompact(n * 100)}
          />
          <SocialIssues issues={blocking} partner={info.partner} live={isLive(state)} />
          <ChannelOrdersCard
            title={copy.recentHeading(name)}
            empty={copy.recentEmpty(name)}
            orders={data.recent}
          />
        </div>
        <aside className="flex flex-col gap-5">
          {data.meta.length > 0 ? (
            <>
              <MetaConnectionCard channel={channel} surfaces={data.meta} />
              <hr className="border-border" />
            </>
          ) : null}
          <section className="flex flex-col gap-2" aria-labelledby="social-connection">
            <h2 id="social-connection" className="text-body font-semibold text-ink-strong">
              {copy.connection}
            </h2>
            <dl className="flex flex-col gap-1.5 text-body">
              {[
                { label: copy.partner, value: info.partner, shown: true },
                { label: copy.account, value: state.account ?? shared.card.none, shown: true },
                {
                  label: copy.requestedOn,
                  value: state.requestedAt ? format.date(state.requestedAt) : shared.card.none,
                  shown: requested,
                },
                { label: copy.checkout, value: shared.controls.rows.onStore, shown: true },
              ]
                .filter((r) => r.shown)
                .map((r) => (
                  <div key={r.label} className="flex items-center justify-between gap-3">
                    <dt className="text-foreground">{r.label}</dt>
                    <dd className="truncate text-muted-foreground">{r.value}</dd>
                  </div>
                ))}
            </dl>
          </section>
          <hr className="border-border" />
          <section className="flex flex-col gap-1" aria-labelledby="social-about">
            <h2 id="social-about" className="text-body font-semibold text-ink-strong">
              {page.about}
            </h2>
            <p className="text-caption text-muted-foreground">{info.blurb}</p>
          </section>
        </aside>
      </div>
      {connecting ? (
        <ConnectSocialDialog
          open
          onOpenChange={setConnecting}
          channel={channel}
          activeProducts={data.activeProducts}
          connectNow={data.connectNow}
          onRequested={() => router.refresh()}
        />
      ) : null}
      {viewing ? (
        <RequestDialog
          open
          onOpenChange={setViewing}
          channel={channel}
          name={name}
          requestedAt={state.requestedAt}
          onWithdrawn={() => router.refresh()}
        />
      ) : null}
      <ManageChannelDialog
        open={managing}
        onOpenChange={setManaging}
        channel={channel}
        name={name}
        state={state}
      />
    </PageBody>
  )
}
