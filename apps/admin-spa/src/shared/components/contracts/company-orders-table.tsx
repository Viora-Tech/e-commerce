'use client'

import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import type { CompanyDetail } from '@/components/companies/company-types'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import StatusLabel from '@/components/status/status-label'
import SimpleTable from '@/components/table/simple-table'
import { companyPageContent } from '@/data/companies'
import { companyContractsContent, contractsContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { termsLabel } from './contract-labels'
import type { ContractOverview } from './contract-types'

type CompanyOrdersTableProps = { company: CompanyDetail; dues: ContractOverview['dues'] }

/** The company's latest orders with when each is due, for a store that sells on payment terms. */
export default function CompanyOrdersTable({ company, dues }: CompanyOrdersTableProps) {
  // Hooks
  const { orders: copy } = useCopy(companyPageContent)
  const { orders: table } = useCopy(companyContractsContent)
  const shared = useCopy(contractsContent)
  const fmt = useFormat()

  // Render logic
  const dueOf = new Map(dues.map((d) => [d.orderId, d]))
  const orders = company.orders

  return (
    <DataCard title={copy.heading} flush={orders.length > 0}>
      {orders.length === 0 ? (
        <EmptyState variant="plain" size="sm" body={copy.empty} />
      ) : (
        <SimpleTable
          label={copy.heading}
          className="min-w-[36rem]"
          columns={[
            { key: 'order', label: table.columns.order },
            { key: 'by', label: table.columns.by },
            { key: 'payment', label: table.columns.payment, className: 'w-40' },
            { key: 'status', label: table.columns.status, className: 'w-32' },
          ]}
        >
          {orders.map((o) => {
            const due = dueOf.get(o.id)
            return (
              <TableRow key={o.id}>
                <TableCell>
                  <span className="flex flex-col">
                    <Link
                      href={routes.orders.detail(o.id)}
                      className="text-body-strong text-ink-strong hover:underline"
                    >
                      #{o.number}
                    </Link>
                    <span className="text-caption text-muted-foreground tabular-nums">
                      {fmt.money(o.totalPaise)} · {fmt.date(o.placedAt)}
                    </span>
                  </span>
                </TableCell>
                <TableCell>{o.customerName || o.customerEmail}</TableCell>
                <TableCell>
                  {due?.dueAt ? (
                    <span className="flex flex-col">
                      {table.due(fmt.pattern(due.dueAt, { day: 'numeric', month: 'short' }))}
                      <span className="text-caption text-muted-foreground">
                        {termsLabel(shared.terms, due.paymentTerms, '')}
                      </span>
                    </span>
                  ) : (
                    <StatusLabel kind="orderPayment" value={o.paymentStatus} />
                  )}
                </TableCell>
                <TableCell>
                  {o.status === 'cancelled' ? (
                    <StatusLabel kind="order" value={o.status} variant="soft" />
                  ) : (
                    <StatusLabel kind="fulfilment" value={o.fulfillmentStatus} variant="soft" />
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </SimpleTable>
      )}
    </DataCard>
  )
}
