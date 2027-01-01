'use client'

import type { ReactNode } from 'react'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import StatusChip from '@/components/layout/status-chip'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import type { Setup } from './whatsapp-state'

const QUALITY_TONE: Record<string, 'success' | 'attention' | 'danger' | 'neutral'> = {
  GREEN: 'success',
  UNFLAGGED: 'success',
  YELLOW: 'attention',
  RED: 'danger',
  FLAGGED: 'danger',
}

/**
 * Apps → WhatsApp → Settings' Connection card (CK's account card): the number and its display
 * name, Meta's quality rating and daily messaging limit as its webhooks last reported them,
 * whether the number stays on the WhatsApp Business app (coexistence) or is Inbox only, how it
 * was connected and the template language.
 */
export default function ConnectionCard() {
  // Hooks
  const copy = useCopy(whatsappHomeContent)
  const { data } = useLoad<Setup>(() => api.platformApps.whatsappSetup())

  // Early returns
  const words = copy.connection
  if (!data) return <DataCardSkeleton fields={4} lines={0} />

  // Render logic
  const c = data.connection
  const quality = c.quality.toUpperCase()
  const statusKey = c.status === 'disconnected' ? 'removed' : (c.status ?? '')
  const rows: { label: string; value: ReactNode }[] = [
    { label: words.number, value: data.number?.label ?? words.notConnected },
    { label: words.name, value: c.verifiedName || words.unknown },
    {
      label: words.quality,
      value: quality ? (
        <StatusChip tone={QUALITY_TONE[quality] ?? 'neutral'}>
          {words.qualityWords[quality] ?? quality}
        </StatusChip>
      ) : (
        words.unknown
      ),
    },
    { label: words.limit, value: words.limitWords[c.limit] ?? (c.limit || words.unknown) },
    {
      label: words.mode,
      value: !data.via ? words.notConnected : c.coexistence ? words.coexistence : words.apiOnly,
    },
    {
      label: words.via,
      value:
        data.via === 'signup'
          ? words.viaSignup
          : data.via === 'manual'
            ? words.viaManual
            : words.notConnected,
    },
    { label: words.language, value: c.language },
  ]
  if (statusKey) {
    rows.unshift({
      label: words.status,
      value: (
        <StatusChip tone={statusKey === 'active' ? 'success' : 'danger'}>
          {words.statusWords[statusKey] ?? statusKey}
        </StatusChip>
      ),
    })
  }

  return (
    <DataCard title={words.title} subtitle={words.help} bodyClassName="flex flex-col gap-3">
      <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-body">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 break-words text-foreground">{r.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-caption text-muted-foreground">{words.qualityHelp}</p>
    </DataCard>
  )
}
