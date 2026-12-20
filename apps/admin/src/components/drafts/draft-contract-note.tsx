'use client'

import { termsLabel } from '@/components/contracts/contract-labels'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { contractsContent, draftContractContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { DraftContractTerms } from './draft-contract-state'

type DraftContractNoteProps = { contract: DraftContractTerms }

/** Names the signed contract a new draft's payment terms and prices came from. */
export default function DraftContractNote({ contract }: DraftContractNoteProps) {
  // Hooks
  const copy = useCopy(draftContractContent)
  const shared = useCopy(contractsContent)

  // Render logic
  return (
    <DataCard title={copy.heading} bodyClassName="flex flex-col gap-1">
      <Link
        href={routes.customers.contract(contract.companyId, contract.contractId)}
        className="text-body-strong text-ink-strong hover:underline"
      >
        {contract.name}
      </Link>
      <p className="text-caption text-muted-foreground">
        {copy.terms(termsLabel(shared.terms, contract.paymentTerms, shared.notSet))}
        {contract.priceListName ? ` ${copy.prices(contract.priceListName)}` : ''} {copy.change}
      </p>
    </DataCard>
  )
}
