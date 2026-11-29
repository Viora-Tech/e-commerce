'use client'

import StatStrip from '@/components/layout/stat-strip'
import { companyPageContent } from '@/data/companies'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDate } from '@/lib/format-date'
import { formatPaiseWhole } from '@/lib/money'
import type { CompanyDetail } from './company-types'

type CompanySummaryStripProps = { company: CompanyDetail }

/** The strip under the header: orders, amount spent (cancelled orders left out), contacts, since. */
export default function CompanySummaryStrip({ company }: CompanySummaryStripProps) {
  // Hooks
  const copy = useCopy(companyPageContent)
  const locale = useLocale()

  // Render logic
  const t = company.totals

  return (
    <StatStrip
      tiles={[
        { id: 'orders', label: copy.summary.orders, value: String(t.orderCount) },
        { id: 'spent', label: copy.summary.spent, value: formatPaiseWhole(t.spentPaise, locale) },
        { id: 'contacts', label: copy.summary.contacts, value: String(t.contactCount) },
        { id: 'since', label: copy.summary.since, value: formatDate(company.createdAt, locale) },
      ]}
    />
  )
}
