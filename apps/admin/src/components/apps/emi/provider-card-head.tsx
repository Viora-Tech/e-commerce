'use client'

import type { EmiProviderStatus } from '@commerce/plugin-emi/offer'
import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'

type ProviderCardHeadProps = {
  /** The provider's logo in `public/`. */
  logo: string
  name: string
  help: string
  status: EmiProviderStatus
  /** The switch that shows it, or a Connect link. */
  action: ReactNode
}

const TONE = {
  ready: 'success',
  'not-connected': 'neutral',
  'emi-off-at-checkout': 'attention',
} as const

/**
 * The head of one provider's card (Figma frame 3): its logo, name and status chip, a line on what
 * it offers, and on the right the switch that shows it (or Connect when it is not connected).
 */
export default function ProviderCardHead({
  logo,
  name,
  help,
  status,
  action,
}: ProviderCardHeadProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const label =
    status === 'ready'
      ? copy.provider.connected
      : status === 'not-connected'
        ? copy.provider.notConnected
        : copy.provider.emiOff

  return (
    <div className="flex items-start gap-3">
      <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-white p-1.5">
        {/* biome-ignore lint/performance/noImgElement: a small fixed logo from public/ */}
        <img src={logo} alt="" className="size-full object-contain" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body font-semibold text-ink-strong">{name}</span>
          <StatusChip tone={TONE[status]}>{label}</StatusChip>
        </div>
        <p className="text-caption text-muted-foreground">{help}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}
