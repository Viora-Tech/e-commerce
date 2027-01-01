'use client'

import StatStrip from '@/components/layout/stat-strip'
import { customerPageContent } from '@/data/customer-page'
import { customerDetailContent } from '@/data/customers'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { customerStart } from '@/lib/customer-start'
import { formatPaiseWhole } from '@/lib/money'
import type { CustomerDetail } from './customer-detail-types'
import { day } from './customer-detail-types'
import { customerGroup } from './customer-group'

type CustomerSummaryStripProps = { customer: CustomerDetail }

/**
 * The strip under the header in Shopify's order: amount spent, orders, customer since and the
 * group their orders put them in (new, returning, loyal, at risk). One line of figures, no notes.
 */
export default function CustomerSummaryStrip({ customer }: CustomerSummaryStripProps) {
  // Hooks
  const detail = useCopy(customerDetailContent)
  const page = useCopy(customerPageContent)
  const locale = useLocale()

  // Render logic
  const copy = detail.summary
  const t = customer.totals
  const group = customerGroup(t)

  return (
    <StatStrip
      tiles={[
        { id: 'spent', label: copy.spent, value: formatPaiseWhole(t.spentPaise, locale) },
        { id: 'orders', label: copy.orders, value: String(t.orderCount) },
        { id: 'since', label: copy.since, value: day(customerStart(customer), locale) },
        { id: 'group', label: page.group.label, value: page.group[group.kind] },
      ]}
    />
  )
}
