'use client'

import type { RiskLevel } from '@commerce/core/cod-rto'
import {
  CalendarIcon,
  Cursor,
  FileText,
  Globe,
  type IconComponent,
  LinkIcon,
  Megaphone,
  ShieldCheck,
  Tag,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import DataCard from '@/components/layout/data-card'
import MoreDetails from '@/components/layout/more-details'
import { saleSourceContent } from '@/data/sale-source'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { orderChannel } from '@/lib/order-channel'
import { type SaleAttribution, sourceMedium } from '@/lib/sale-source'
import SalesChannelCard from './sales-channel-card'

type ConversionCardProps = {
  orderId: string
  /** The touch stored on the order; null when the shopper's visit was not recorded. */
  attribution: SaleAttribution | null | undefined
  /** The COD & RTO app is installed: its risk level shows as Fraud risk. */
  codRto: boolean
}

type Row = { key: string; icon: IconComponent; label: string; value: string; className?: string }

const RISK_TONE: Record<RiskLevel, string> = {
  low: 'text-success',
  medium: 'text-warning',
  high: 'text-danger',
}

/**
 * The order page's Conversion card (was "Where it came from"; Figma "Order page · Right column
 * review", change 4): one row per fact with its icon. Fraud risk (from the COD & RTO score),
 * Source and Landing page show; came from, source / medium, campaign, affiliate code and the
 * visit time open with View more details. An agent or social sale keeps its own card.
 */
export default function ConversionCard({ orderId, attribution, codRto }: ConversionCardProps) {
  // Hooks
  const copy = useCopy(saleSourceContent)
  const fmt = useFormat()
  const { data: cod } = useLoad(
    () => (codRto ? api.codRto.forOrder({ orderId }) : Promise.resolve(null)),
    [orderId, codRto],
  )

  // Early returns
  const soldThrough = orderChannel(attribution)
  if (attribution && soldThrough) {
    return (
      <SalesChannelCard
        channel={soldThrough}
        cameFrom={attribution.referrer ?? attribution.source ?? null}
        campaign={attribution.campaign ?? null}
      />
    )
  }

  // Render logic
  const c = copy.conversion
  const a = attribution ?? null
  const risk = cod?.risk ?? null
  const channel = a ? (copy.channels[a.channel as keyof typeof copy.channels] ?? a.channel) : null
  const top: (Row | null)[] = [
    risk
      ? {
          key: 'risk',
          icon: ShieldCheck,
          label: c.fraudRisk,
          value: c.risk[risk.level] ?? risk.level,
          className: RISK_TONE[risk.level],
        }
      : null,
    {
      key: 'source',
      icon: Cursor,
      label: c.source,
      value: !a ? copy.notRecorded : a.channel === 'direct' ? c.direct : (channel ?? ''),
    },
    a?.landing ? { key: 'landing', icon: FileText, label: c.landing, value: a.landing } : null,
  ]
  const more: (Row | null)[] = a
    ? [
        a.referrer ? { key: 'from', icon: Globe, label: copy.cameFrom, value: a.referrer } : null,
        sourceMedium(a)
          ? {
              key: 'utm',
              icon: LinkIcon,
              label: copy.sourceMedium,
              value: sourceMedium(a) as string,
            }
          : null,
        a.at ? { key: 'at', icon: CalendarIcon, label: copy.visited, value: fmt.when(a.at) } : null,
        a.campaign
          ? { key: 'campaign', icon: Megaphone, label: copy.campaign, value: a.campaign }
          : null,
        a.ref ? { key: 'ref', icon: Tag, label: copy.affiliate, value: a.ref } : null,
      ]
    : []
  const shown = top.filter((r): r is Row => r !== null)
  const hidden = more.filter((r): r is Row => r !== null)

  return (
    <DataCard title={c.title}>
      <div className="flex flex-col gap-3 text-body">
        <RowList rows={shown} />
        {hidden.length > 0 ? (
          <MoreDetails>
            <RowList rows={hidden} />
          </MoreDetails>
        ) : null}
      </div>
    </DataCard>
  )
}

type RowListProps = { rows: Row[] }

/** Icon and grey label on the left, the value on the right, one fact per line. */
function RowList({ rows }: RowListProps) {
  return (
    <dl className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.key} className="flex min-w-0 items-center justify-between gap-3">
          <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
            <r.icon className="size-4" aria-hidden="true" />
            {r.label}
          </dt>
          <dd className={cn('min-w-0 truncate text-right', r.className)} title={r.value}>
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
