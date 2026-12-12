'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import StatStrip from '@/components/layout/stat-strip'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { changeOf, percentOf } from './whatsapp-state'

type Stats = Awaited<ReturnType<typeof api.platformApps.whatsappStats>>

const DAYS = [7, 30, 90] as const
type Days = (typeof DAYS)[number]

/**
 * Home's Performance card (CK's dashboard figures): sent, delivered, read, replies, failed and
 * revenue from carts a WhatsApp reminder brought back, for the chosen period against the one
 * before.
 */
export default function StatsCard() {
  // Hooks
  const copy = useCopy(whatsappHomeContent)
  const f = useFormat()
  const [days, setDays] = useState<Days>(30)
  const { data, failed, retry } = useLoad<Stats>(
    () => api.platformApps.whatsappStats({ days }),
    [days],
  )

  // Render logic
  const words = copy.home
  const now = data?.current
  const before = data?.previous
  const vs = words.vsBefore
  const items = Object.fromEntries(DAYS.map((d) => [String(d), words.range[d] ?? String(d)]))
  const picker = (
    <Select
      items={items}
      value={String(days)}
      onValueChange={(v) => v && setDays(Number(v) as Days)}
    >
      <SelectTrigger size="sm" aria-label={words.rangeLabel} className="w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {DAYS.map((d) => (
          <SelectItem key={d} value={String(d)}>
            {words.range[d]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <DataCard title={words.performance} subtitle={words.performanceHelp} action={picker} flush>
      <div className="border-hairline border-t p-4">
        {!data && failed ? (
          <LoadFailedState heading={words.statsFailed} onRetry={retry} />
        ) : (
          <StatStrip
            loading={!data}
            placeholders={6}
            tiles={
              now && before
                ? [
                    {
                      id: 'sent',
                      label: words.tiles.sent,
                      value: f.number(now.sent),
                      trend: changeOf(now.sent, before.sent),
                      trendNote: vs,
                    },
                    {
                      id: 'delivered',
                      label: words.tiles.delivered,
                      value: f.number(now.delivered),
                      note: words.ofSent(percentOf(now.delivered, now.sent)),
                    },
                    {
                      id: 'read',
                      label: words.tiles.read,
                      value: f.number(now.read),
                      note: words.ofDelivered(percentOf(now.read, now.delivered)),
                    },
                    {
                      id: 'replies',
                      label: words.tiles.replies,
                      value: f.number(now.replies),
                      trend: changeOf(now.replies, before.replies),
                      trendNote: vs,
                    },
                    {
                      id: 'failed',
                      label: words.tiles.failed,
                      value: f.number(now.failed),
                      trend: changeOf(now.failed, before.failed),
                      trendNote: vs,
                      invert: true,
                    },
                    {
                      id: 'recovered',
                      label: words.tiles.recovered,
                      value: f.money(now.recoveredPaise),
                      note: words.recoveredNote(now.recoveredOrders),
                    },
                  ]
                : []
            }
          />
        )}
      </div>
    </DataCard>
  )
}
