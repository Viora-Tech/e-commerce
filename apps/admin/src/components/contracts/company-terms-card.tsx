'use client'

import DataCard from '@/components/layout/data-card'
import { companyContractsContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { termsLine } from './contract-labels'
import type { ContractOverview } from './contract-types'

type CompanyTermsCardProps = { terms: ContractOverview['terms'] }

/** The payment terms the company's new draft orders start with: the latest signed contract's. */
export default function CompanyTermsCard({ terms }: CompanyTermsCardProps) {
  // Hooks
  const { paymentTerms: copy } = useCopy(companyContractsContent)
  const fmt = useFormat()

  // Render logic
  return (
    <DataCard title={copy.heading} bodyClassName="flex flex-col gap-2">
      {terms ? (
        <>
          <p className="text-body-strong text-ink-strong">
            {termsLine(copy.long, terms.paymentTerms)}
          </p>
          {terms.signedAt ? (
            <p className="text-caption text-muted-foreground">
              {copy.from(fmt.pattern(terms.signedAt, { day: 'numeric', month: 'short' }))}
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-caption text-muted-foreground">{copy.none}</p>
      )}
    </DataCard>
  )
}
