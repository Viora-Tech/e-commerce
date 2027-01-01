'use client'

import { Building2, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { TableCell } from '@commerce/ui/shadcn/table'
import { useEffect, useState } from 'react'
import SearchField from '@/components/fields/search-field'
import EmptyState from '@/components/layout/empty-state'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import { TILE } from '@/components/status/tile-tone'
import LinkRow from '@/components/table/link-row'
import SimpleTable from '@/components/table/simple-table'
import { companiesContent } from '@/data/companies'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { formatPaiseWhole } from '@/lib/money'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CompanyFormDialog from './company-form-dialog'
import type { CompanyRow } from './company-types'

type CompaniesListProps = {
  /** The first page the server read, before any search. */
  initial: CompanyRow[]
  /** Open the Add company dialog (the page header's button). */
  adding: boolean
  onAddingChange: (open: boolean) => void
}

const SEARCH_DEBOUNCE_MS = 250

/** The companies in a table card with a search box, or the empty state that says what they are for. */
export default function CompaniesList({ initial, adding, onAddingChange }: CompaniesListProps) {
  // Hooks
  const copy = useCopy(companiesContent)
  const locale = useLocale()
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<CompanyRow[]>(initial)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const term = search.trim()
    if (!term) {
      setRows(initial)
      setFailed(false)
      return
    }
    let cancelled = false
    const t = setTimeout(() => {
      api.companies
        .list({ search: term })
        .then((r) => {
          if (cancelled) return
          setRows(r)
          setFailed(false)
        })
        .catch(() => {
          if (!cancelled) setFailed(true)
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [search, initial])

  // Event handlers
  const handleSaved = (id: string) => router.push(routes.customers.company(id))

  // Render logic
  const dialog = adding ? (
    <CompanyFormDialog open onOpenChange={onAddingChange} onSaved={handleSaved} />
  ) : null

  if (initial.length === 0) {
    return (
      <>
        <Card>
          <EmptyState
            icon={Building2}
            heading={copy.empty.heading}
            body={copy.empty.body}
            action={
              <Button onClick={() => onAddingChange(true)}>
                <Plus />
                {copy.add}
              </Button>
            }
          />
        </Card>
        {dialog}
      </>
    )
  }

  return (
    <>
      <Card gap="none" inset="y-none" className="overflow-hidden">
        <div className="border-b border-border p-3">
          <SearchField
            aria-label={copy.search}
            placeholder={copy.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-sm"
          />
        </div>
        {failed || rows.length === 0 ? (
          <EmptyState variant="plain" size="md" body={failed ? copy.loadFailed : copy.noMatch} />
        ) : (
          <SimpleTable
            label={copy.title}
            columns={[
              { key: 'name', label: copy.columns.name },
              { key: 'gstin', label: copy.columns.gstin, className: 'w-48' },
              { key: 'contacts', label: copy.columns.contacts, align: 'end', className: 'w-28' },
              { key: 'orders', label: copy.columns.orders, align: 'end', className: 'w-24' },
              { key: 'spent', label: copy.columns.spent, align: 'end', className: 'w-36' },
            ]}
          >
            {rows.map((c) => (
              <LinkRow key={c.id} href={routes.customers.company(c.id)}>
                <TableCell className="max-w-0">
                  <span className="flex min-w-0 items-center gap-3">
                    <IconBadge icon={Building2} tone={TILE.customers} size="sm" />
                    <Link
                      href={routes.customers.company(c.id)}
                      className="truncate font-medium text-ink-strong hover:underline"
                    >
                      {c.name}
                    </Link>
                  </span>
                </TableCell>
                <TableCell className={c.gstin ? 'font-mono' : 'text-muted-foreground'}>
                  {c.gstin ?? copy.noGstin}
                </TableCell>
                <TableCell className="text-right tabular-nums">{c.contactCount}</TableCell>
                <TableCell className="text-right tabular-nums">{c.orderCount}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatPaiseWhole(c.spentPaise, locale)}
                </TableCell>
              </LinkRow>
            ))}
          </SimpleTable>
        )}
      </Card>
      {dialog}
    </>
  )
}
