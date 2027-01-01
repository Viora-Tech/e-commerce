'use client'

import { MessageSquare } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import { contractPageContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { ContractDetail } from './contract-types'

type ContractChangeCardProps = { contract: ContractDetail }

/** What the company asked to change since the contract was last sent; nothing without a message. */
export default function ContractChangeCard({ contract }: ContractChangeCardProps) {
  // Hooks
  const { change: copy } = useCopy(contractPageContent)
  const fmt = useFormat()

  // Render logic
  // Newest first, so everything before the latest sending is about that sending.
  const sentAt = contract.events.findIndex((e) => e.kind === 'sent' || e.kind === 'resent')
  const asked = contract.events
    .slice(0, sentAt === -1 ? 0 : sentAt)
    .filter((e) => e.kind === 'change_asked' && e.message)

  return asked.length > 0 ? (
    <DataCard
      title={copy.heading(contract.sentToName || contract.sentToEmail || contract.companyName)}
      bodyClassName="flex flex-col gap-3"
    >
      <ul className="flex flex-col gap-3">
        {asked.map((e) => (
          <li key={e.id} className="flex items-start gap-3">
            <MessageSquare
              className="size-4 shrink-0 translate-y-0.5 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body break-words whitespace-pre-line text-foreground">
                {e.message}
              </span>
              <span className="text-caption text-muted-foreground">
                {fmt.dateTime(e.createdAt)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {contract.status === 'sent' || contract.status === 'viewed' ? (
        <p className="text-caption text-muted-foreground">{copy.help}</p>
      ) : null}
    </DataCard>
  ) : null
}
