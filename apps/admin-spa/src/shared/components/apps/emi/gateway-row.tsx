'use client'

import type { EmiProviderStatus } from '@commerce/plugin-emi/offer'
import { AccordionContent, AccordionItem, AccordionTrigger } from '@commerce/ui/shadcn/accordion'
import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'

type GatewayRowProps = {
  /** The accordion value that opens this row. */
  value: string
  /** The gateway's logo in `public/`. */
  logo: string
  name: string
  /** One line on what it offers, at the top of the open row. */
  help: string
  status: EmiProviderStatus
  /** The gateway is one of the providers shown. */
  on: boolean
  /** The switch that shows it, or a Connect link; outside the row's button. */
  action: ReactNode
  /** The gateway's own settings, shown when the row is open. */
  children?: ReactNode
}

/** Ready when connected and shown, Off when connected but hidden, else it still needs setup. */
function badgeOf(status: EmiProviderStatus, on: boolean): 'ready' | 'off' | 'needsSetup' {
  if (status !== 'ready') return 'needsSetup'
  return on ? 'ready' : 'off'
}

const TONE = { ready: 'success', off: 'neutral', needsSetup: 'attention' } as const

/**
 * One gateway in the Payment gateways card: a short row (logo, name, status chip, chevron, and
 * the switch on the right) that opens to the gateway's settings.
 */
export default function GatewayRow({
  value,
  logo,
  name,
  help,
  status,
  on,
  action,
  children,
}: GatewayRowProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const badge = badgeOf(status, on)

  return (
    <AccordionItem value={value} className="border-hairline">
      <div className="flex items-center gap-3 px-5">
        <div className="min-w-0 flex-1">
          <AccordionTrigger className="items-center gap-3 rounded-none py-3 hover:no-underline">
            <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-white p-1">
              {/* biome-ignore lint/performance/noImgElement: a small fixed logo from public/ */}
              <img src={logo} alt="" className="size-full object-contain" />
            </span>
            <span className="truncate text-body font-semibold text-ink-strong">{name}</span>
            <StatusChip tone={TONE[badge]}>{copy.provider[badge]}</StatusChip>
          </AccordionTrigger>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      <AccordionContent className="flex flex-col gap-4 px-5 pb-5 [&_p:not(:last-child)]:mb-0">
        <p className="text-caption text-muted-foreground">{help}</p>
        {children}
      </AccordionContent>
    </AccordionItem>
  )
}
