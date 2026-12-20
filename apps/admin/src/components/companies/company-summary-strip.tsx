'use client'

import type { ContractOverview } from '@/components/contracts/contract-types'
import StatStrip from '@/components/layout/stat-strip'
import { companyPageContent } from '@/data/companies'
import { companyContractsContent } from '@/data/contracts'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDate } from '@/lib/format-date'
import { formatPaiseWhole } from '@/lib/money'
import type { CompanyDetail } from './company-types'

type CompanySummaryStripProps = {
  company: CompanyDetail
  /** Adds the Contracts tile and the small notes; null while the store does not use contracts. */
  contracts: ContractOverview | null
}

/** The strip under the header: orders, amount spent (cancelled orders left out), contacts, since; contracts too when used. */
export default function CompanySummaryStrip({ company, contracts }: CompanySummaryStripProps) {
  // Hooks
  const copy = useCopy(companyPageContent)
  const { summary: notes } = useCopy(companyContractsContent)
  const locale = useLocale()

  // Render logic
  const t = company.totals
  const waiting =
    contracts?.contracts.filter((c) => c.status === 'sent' || c.status === 'viewed').length ?? 0

  return (
    <StatStrip
      tiles={[
        {
          id: 'orders',
          label: copy.summary.orders,
          value: String(t.orderCount),
          ...(contracts && t.orderCount > 0 ? { note: notes.unpaid(contracts.dues.length) } : {}),
        },
        { id: 'spent', label: copy.summary.spent, value: formatPaiseWhole(t.spentPaise, locale) },
        {
          id: 'contacts',
          label: copy.summary.contacts,
          value: String(t.contactCount),
          ...(contracts ? { note: notes.canSign(contracts.signerIds.length) } : {}),
        },
        ...(contracts
          ? [
              {
                id: 'contracts',
                label: notes.contracts,
                value: String(contracts.contracts.length),
                note: notes.waiting(waiting),
              },
            ]
          : []),
        { id: 'since', label: copy.summary.since, value: formatDate(company.createdAt, locale) },
      ]}
    />
  )
}
