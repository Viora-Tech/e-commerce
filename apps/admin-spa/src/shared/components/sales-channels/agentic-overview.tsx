'use client'

import type { AgenticOverview } from '@commerce/core'
import {
  AI_AGENTS,
  type AiAgent,
  type ChannelState,
  isLive,
  needsReconnect,
} from '@commerce/core/sales-channels'
import { AgenticSales, InfoIcon, SlidersHorizontal } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useState } from 'react'
import ActionMenu from '@/components/layout/action-menu'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { agentReadyContent } from '@/data/agent-knowledge'
import { agenticHomeContent } from '@/data/agentic-home'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AgentTestQuery from './agent-test-query'
import AgenticChannelRow from './agentic-channel-row'
import AgenticSources from './agentic-sources'
import ChannelBar from './channel-bar'
import ChannelOrdersCard from './channel-orders-card'
import ChannelSteps from './channel-steps'
import ConnectAgentDialog from './connect-agent-dialog'
import ManageChannelDialog from './manage-channel-dialog'
import RequestDialog from './request-dialog'

type AgenticOverviewPageProps = {
  data: AgenticOverview
  knowledge: { published: number; total: number } | null
}

/** A catalog scoring this or more reads as ready for AI agents. */
const READY_SCORE = 80

/**
 * Sales channels › Agentic, copied from Shopify's Agentic app home (1 Dec 2026): a slim bar with
 * a ⋯ menu, a big status line, the "Get ready" steps, and on the right the Channels list (each
 * opens its card) and the Sources it reads. Live agents add the reconnect bar, the last 30 days
 * and recent agent orders; the test search stays under the steps.
 */
export default function AgenticOverviewPage({ data, knowledge }: AgenticOverviewPageProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(agenticHomeContent)
  const ready = useCopy(agentReadyContent)
  const shared = useCopy(salesChannelsContent)
  const format = useFormat()
  const [connecting, setConnecting] = useState<{ agent: AiAgent | null } | null>(null)
  const [viewing, setViewing] = useState<AiAgent | null>(null)
  const [managing, setManaging] = useState(false)

  // Event handlers
  const handleOpen = (agent: AiAgent, state: ChannelState) => {
    if (agent === 'chatgpt' && isLive(state)) setManaging(true)
    else if (isLive(state)) router.push(routes.salesChannels.agenticControls())
    else setViewing(agent)
  }

  // Render logic
  const states = Object.fromEntries(data.agents.map((a) => [a.agent, a.state])) as Record<
    AiAgent,
    ChannelState
  >
  const viewed = viewing ? states[viewing] : null
  const { totals, products, readiness } = data
  // The bar speaks for the agent that most needs a look: lost access, then a running sync.
  const featured =
    data.agents.find((a) => needsReconnect(a.state)) ??
    data.agents.find((a) => a.state.status === 'syncing' || a.state.status === 'first_sync')
  const live = data.agents.filter((a) => isLive(a.state) && !needsReconnect(a.state))
  const anyActive = data.agents.some((a) => a.state.status !== 'not_connected')
  const steps = [
    {
      id: 'catalog',
      done: readiness.score >= READY_SCORE,
      title: shared.getReady.steps.catalog.title,
      body: shared.getReady.steps.catalog.body(readiness.score, readiness.issues),
      href: routes.salesChannels.agenticReadiness(),
    },
    {
      id: 'visible',
      done: products.visible > 0,
      title: shared.getReady.steps.visible.title,
      body: shared.getReady.steps.visible.body(products.visible, products.active),
      href: routes.salesChannels.agenticControls(),
    },
    ...(knowledge
      ? [
          {
            id: 'knowledge',
            done: knowledge.published > 0,
            title: ready.step.title,
            body: ready.step.body(knowledge.published, knowledge.total),
            href: routes.salesChannels.agenticKnowledge(),
          },
        ]
      : []),
  ]

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.section, href: routes.salesChannels.agentic(), icon: AgenticSales }}
        actions={
          <ActionMenu
            label={copy.more}
            trigger="kebab"
            items={[
              { label: copy.menu.connect, onSelect: () => setConnecting({ agent: null }) },
              { label: copy.menu.controls, href: routes.salesChannels.agenticControls() },
              { label: copy.menu.readiness, href: routes.salesChannels.agenticReadiness() },
              { label: copy.menu.knowledge, href: routes.salesChannels.agenticKnowledge() },
            ]}
          />
        }
      />
      <div className="mx-auto grid w-full max-w-[60rem] gap-8 lg:grid-cols-[minmax(0,1fr)_14.5rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <h2 className="mb-4 max-w-[30rem] text-pretty text-stat-md text-ink-strong">
            {live.length > 0
              ? copy.headline.live(live.map((a) => shared.agents[a.agent].name).join(', '))
              : copy.headline.waiting}
          </h2>
          {featured ? (
            <ChannelBar
              state={featured.state}
              name={shared.agents[featured.agent].name}
              onReconnect={() => setConnecting({ agent: featured.agent })}
              onWithdraw={() => setViewing(featured.agent)}
            />
          ) : null}
          <ChannelSteps id="agentic-get-ready" heading={copy.getReady} steps={steps} />
          {anyActive ? (
            <ChannelOrdersCard
              title={shared.overview.recentHeading}
              empty={shared.overview.recentEmpty}
              orders={data.recent}
              showChannel
            />
          ) : null}
          <AgentTestQuery />
          <p className="text-center text-caption text-muted-foreground">{copy.terms}</p>
        </div>
        <aside className="flex flex-col gap-5">
          <section className="flex flex-col gap-1" aria-labelledby="agentic-channels">
            <div className="flex items-center justify-between gap-2">
              <h2 id="agentic-channels" className="text-body font-semibold text-ink-strong">
                {copy.channels.heading}
              </h2>
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={copy.channels.settings}
                      className="size-7"
                    />
                  }
                >
                  <SlidersHorizontal aria-hidden="true" />
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 gap-3 p-3">
                  <Button
                    className="w-full"
                    nativeButton={false}
                    render={<Link href={routes.salesChannels.agenticControls()} />}
                  >
                    <SlidersHorizontal aria-hidden="true" />
                    {copy.channels.controls}
                  </Button>
                  <p className="text-caption text-muted-foreground">{copy.channels.settingsBody}</p>
                </PopoverContent>
              </Popover>
            </div>
            <ul className="flex flex-col">
              {AI_AGENTS.map((agent) => (
                <AgenticChannelRow
                  key={agent}
                  agent={agent}
                  state={states[agent]}
                  orders={data.agents.find((a) => a.agent === agent)?.orders ?? 0}
                  onConnect={() => setConnecting({ agent })}
                  onOpen={() => handleOpen(agent, states[agent])}
                />
              ))}
              <li className="flex items-center gap-1.5 px-1.5 py-1.5 text-body text-foreground">
                <span
                  aria-hidden="true"
                  className="size-5 shrink-0 rounded border border-dashed border-border"
                />
                <span className="ml-1">{copy.channels.other}</span>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={copy.channels.otherTip}
                        className="inline-flex rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      />
                    }
                  >
                    <InfoIcon aria-hidden="true" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent className="max-w-60">{copy.channels.otherTip}</TooltipContent>
                </Tooltip>
              </li>
            </ul>
          </section>
          <hr className="border-border" />
          <AgenticSources
            visible={products.visible}
            readiness={readiness}
            knowledge={knowledge}
            readyScore={READY_SCORE}
          />
          {anyActive ? (
            <>
              <hr className="border-border" />
              <section className="flex flex-col gap-2" aria-labelledby="agentic-period">
                <h2 id="agentic-period" className="text-body font-semibold text-ink-strong">
                  {copy.period.heading}
                </h2>
                <dl className="flex flex-col gap-1.5 text-body">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-foreground">{copy.period.orders}</dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {format.number(totals.orders)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-foreground">{copy.period.sales}</dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {format.moneyWhole(totals.revenuePaise)}
                    </dd>
                  </div>
                </dl>
              </section>
            </>
          ) : null}
        </aside>
      </div>
      {connecting ? (
        <ConnectAgentDialog
          open
          onOpenChange={(open) => {
            if (!open) setConnecting(null)
          }}
          agent={connecting.agent}
          states={states}
          score={readiness.score}
          onRequested={() => router.refresh()}
        />
      ) : null}
      {viewing && viewed ? (
        <RequestDialog
          open
          onOpenChange={(open) => {
            if (!open) setViewing(null)
          }}
          channel={viewing}
          name={shared.agents[viewing].name}
          requestedAt={viewed.requestedAt}
          onWithdrawn={() => router.refresh()}
        />
      ) : null}
      <ManageChannelDialog
        open={managing}
        onOpenChange={setManaging}
        channel="chatgpt"
        name={shared.agents.chatgpt.name}
        state={states.chatgpt}
      />
    </PageBody>
  )
}
