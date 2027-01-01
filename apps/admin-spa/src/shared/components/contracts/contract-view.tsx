'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import StatusLabel from '@/components/status/status-label'
import { contractPageContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import ContractActions from './contract-actions'
import ContractChangeCard from './contract-change-card'
import ContractCopy from './contract-copy'
import ContractFactsCards from './contract-facts-cards'
import ContractOrderCard from './contract-order-card'
import ContractProgressCard from './contract-progress-card'
import ContractSnapshotDialog from './contract-snapshot-dialog'
import type { ContractDetail } from './contract-types'

type ContractViewProps = { contract: ContractDetail }

/** A contract that was sent or signed: how far it got, the frozen copy, and who signed it. */
export default function ContractView({ contract }: ContractViewProps) {
  // Hooks
  const copy = useCopy(contractPageContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)

  // Render logic
  const { snapshot, signature, signedAt, sentAt, tokenExpiresAt: until } = contract
  const isSigned = contract.status === 'signed'
  const signed =
    signature && signedAt ? { name: contract.signedName ?? '', signature, at: signedAt } : null
  const linkOver = !isSigned && until !== null && new Date(until) < new Date()

  return (
    <ProoflyDetailPage
      header={
        <>
          <PageHeader
            title={contract.name}
            summary={
              sentAt
                ? copy.sentTo(contract.sentToName || contract.sentToEmail || '', fmt.date(sentAt))
                : undefined
            }
            back={{
              label: contract.companyName,
              href: routes.customers.company(contract.companyId),
            }}
            badges={<StatusLabel kind="contract" value={contract.status} variant="soft" />}
            actions={<ContractActions contract={contract} />}
          />
          {!isSigned && until ? (
            <NoticeBar>{linkOver ? copy.linkOver : copy.linkUntil(fmt.dateTime(until))}</NoticeBar>
          ) : null}
        </>
      }
      main={
        <>
          <ContractChangeCard contract={contract} />
          <ContractProgressCard contract={contract} />
          {snapshot ? (
            <DataCard
              title={isSigned ? copy.copy.signedHeading : copy.copy.sentHeading}
              subtitle={isSigned ? copy.copy.signedNote : copy.copy.sentNote}
              action={
                <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
                  {copy.copy.open}
                </Button>
              }
            >
              <ContractCopy snapshot={snapshot} signed={signed} />
            </DataCard>
          ) : null}
        </>
      }
      side={
        <>
          <ContractFactsCards contract={contract} />
          {contract.draftOrder ? (
            <ContractOrderCard order={contract.draftOrder} signed={isSigned} />
          ) : null}
        </>
      }
    >
      <ContractSnapshotDialog
        snapshot={open ? snapshot : null}
        signed={signed}
        onClose={() => setOpen(false)}
      />
    </ProoflyDetailPage>
  )
}
