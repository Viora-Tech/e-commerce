'use client'

import { CircleCheck, Eye, type IconComponent, Send } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import { contractPageContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { ContractDetail } from './contract-types'

type ContractProgressCardProps = { contract: ContractDetail }

const WHEN = { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } as const

/** Sent, viewed and signed, each with who and when; a step still to come is muted. */
export default function ContractProgressCard({ contract }: ContractProgressCardProps) {
  // Hooks
  const { progress: copy } = useCopy(contractPageContent)
  const fmt = useFormat()

  // Render logic
  const to = contract.sentToName || contract.sentToEmail || ''
  const company = contract.snapshot?.companyName ?? contract.companyName
  const steps: { id: string; icon: IconComponent; label: string; note: string; at: Date | null }[] =
    [
      { id: 'sent', icon: Send, label: copy.sent, note: copy.sentBy(to), at: contract.sentAt },
      {
        id: 'viewed',
        icon: Eye,
        label: copy.viewed,
        note: contract.viewedAt ? copy.viewedBy(to) : copy.notViewed,
        at: contract.viewedAt,
      },
      {
        id: 'signed',
        icon: CircleCheck,
        label: copy.signed,
        note: contract.signedAt
          ? copy.signedBy(contract.signedName ?? '', company)
          : copy.notSigned,
        at: contract.signedAt,
      },
    ]

  return (
    <DataCard title={copy.heading}>
      <ol className="flex flex-col gap-4">
        {steps.map(({ id, icon: Icon, label, note, at }) => (
          <li
            key={id}
            className="flex items-center gap-3 data-waiting:opacity-60"
            data-waiting={at ? undefined : ''}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body text-ink-strong">{label}</span>
              <span className="text-caption text-muted-foreground">{note}</span>
            </span>
            {at ? (
              <time className="shrink-0 text-caption text-muted-foreground tabular-nums">
                {fmt.pattern(at, WHEN)}
              </time>
            ) : null}
          </li>
        ))}
      </ol>
    </DataCard>
  )
}
