'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import StatusLabel from '@/components/status/status-label'
import SimpleTable from '@/components/table/simple-table'
import { companyContractsContent, contractsContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { termsLabel } from './contract-labels'
import type { ContractRow } from './contract-types'

type CompanyContractsCardProps = { companyId: string; contracts: ContractRow[] }

const DAY = { day: 'numeric', month: 'short' } as const

/** A company's contracts: name, payment terms, last change and status, with New contract. */
export default function CompanyContractsCard({ companyId, contracts }: CompanyContractsCardProps) {
  // Hooks
  const copy = useCopy(companyContractsContent)
  const shared = useCopy(contractsContent)
  const fmt = useFormat()

  // Helpers
  const note = (c: ContractRow) => {
    if (c.status === 'signed') return copy.row.signedBy(c.signedName ?? '')
    if (c.status === 'draft') return copy.row.notSent
    if (c.changeAsked) return copy.row.changeAsked
    if (c.linkExpiresAt && new Date(c.linkExpiresAt) < new Date()) return copy.row.linkOver
    return c.draftOrderRef ? copy.row.withDraft(c.draftOrderRef) : copy.row.waiting
  }
  const changed = (c: ContractRow) =>
    copy.change[c.status](
      fmt.pattern(
        { draft: c.updatedAt, sent: c.sentAt, viewed: c.viewedAt, signed: c.signedAt }[c.status] ??
          c.updatedAt,
        DAY,
      ),
    )

  // Render logic
  return (
    <DataCard
      title={copy.heading}
      subtitle={copy.subtitle}
      flush={contracts.length > 0}
      action={
        <Button
          size="sm"
          nativeButton={false}
          render={<Link href={routes.customers.newContract(companyId)} />}
        >
          <Plus aria-hidden="true" />
          {copy.add}
        </Button>
      }
    >
      {contracts.length === 0 ? (
        <EmptyState variant="plain" size="sm" body={copy.empty} />
      ) : (
        <SimpleTable
          label={copy.heading}
          className="min-w-[36rem]"
          columns={[
            { key: 'contract', label: copy.columns.contract },
            { key: 'terms', label: copy.columns.terms, className: 'w-36' },
            { key: 'change', label: copy.columns.change, className: 'w-36' },
            { key: 'status', label: copy.columns.status, className: 'w-28' },
          ]}
        >
          {contracts.map((c) => (
            <TableRow key={c.id}>
              <TableCell>
                <span className="flex min-w-0 flex-col">
                  <Link
                    href={routes.customers.contract(companyId, c.id)}
                    className="truncate text-body-strong text-ink-strong hover:underline"
                  >
                    {c.name}
                  </Link>
                  <span className="truncate text-caption text-muted-foreground">{note(c)}</span>
                </span>
              </TableCell>
              <TableCell>{termsLabel(shared.terms, c.paymentTerms, shared.notSet)}</TableCell>
              <TableCell>{changed(c)}</TableCell>
              <TableCell>
                <StatusLabel kind="contract" value={c.status} variant="soft" />
              </TableCell>
            </TableRow>
          ))}
        </SimpleTable>
      )}
    </DataCard>
  )
}
