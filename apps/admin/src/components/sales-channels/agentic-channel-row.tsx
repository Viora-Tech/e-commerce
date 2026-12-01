'use client'

import {
  type AiAgent,
  type ChannelState,
  isLive,
  needsReconnect,
} from '@commerce/core/sales-channels'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { agenticHomeContent } from '@/data/agentic-home'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { agentChipStatus, channelAction } from '@/lib/channel-status'
import ChannelLogo from './channel-logo'
import ChannelStatusChip from './channel-status-chip'

type AgenticChannelRowProps = {
  agent: AiAgent
  state: ChannelState
  /** Orders from this agent in the last 30 days. */
  orders: number
  onConnect: () => void
  /** View the pending request, or manage a live channel. */
  onOpen: () => void
}

/**
 * One row of Shopify's Agentic "Channels" list: the agent's logo and name with a blue dot when
 * it is on; clicking opens Shopify's channel card (status, what it says, its numbers and the one
 * next step: Connect, Reconnect, View request or Manage).
 */
export default function AgenticChannelRow({
  agent,
  state,
  orders,
  onConnect,
  onOpen,
}: AgenticChannelRowProps) {
  // Hooks
  const info = useCopy(salesChannelsContent.agents[agent])
  const card = useCopy(salesChannelsContent.card)
  const copy = useCopy(agenticHomeContent.channels)
  const format = useFormat()

  // Render logic
  const action = channelAction(state)
  const on = state.status !== 'not_connected'
  const visible =
    isLive(state) && !needsReconnect(state) ? (state.sync.sent ?? state.sync.total) : null

  return (
    <li>
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-body text-foreground transition-colors duration-150 hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
            />
          }
        >
          <ChannelLogo channel={agent} size="sm" className="size-5 rounded [&_svg]:size-3.5" />
          <span className="min-w-0 flex-1 truncate">{info.name}</span>
          <span
            aria-hidden="true"
            className={cn('size-1.5 shrink-0 rounded-full', on ? 'bg-info' : 'bg-transparent')}
          />
        </PopoverTrigger>
        <PopoverContent align="start" side="bottom" className="w-80 gap-0 p-0">
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-center gap-2.5">
              <ChannelLogo channel={agent} size="sm" />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                <span className="truncate text-body font-semibold text-ink-strong">
                  {info.name}
                </span>
                <ChannelStatusChip status={agentChipStatus(state)} />
              </div>
            </div>
            <p className="text-body text-foreground">{info.blurb}</p>
            <p className="text-caption text-muted-foreground">{info.protocol}</p>
            <dl className="grid grid-cols-2 gap-2 text-body">
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">{copy.productsVisible}</dt>
                <dd className="font-medium text-ink-strong tabular-nums">
                  {visible != null ? format.number(visible) : copy.none}
                </dd>
              </div>
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">{copy.orders}</dt>
                <dd className="font-medium text-ink-strong tabular-nums">
                  {orders > 0 ? format.number(orders) : copy.none}
                </dd>
              </div>
            </dl>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/40 px-4 py-3">
            <span className="text-caption text-muted-foreground">{copy.sessionsNote}</span>
            {action === 'view_request' || action === 'manage' ? (
              <Button size="sm" variant="outline" onClick={onOpen}>
                {action === 'manage' ? card.manage : card.viewRequest}
              </Button>
            ) : (
              <Button size="sm" onClick={onConnect}>
                {action === 'reconnect' ? card.reconnect : card.connect}
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </li>
  )
}
