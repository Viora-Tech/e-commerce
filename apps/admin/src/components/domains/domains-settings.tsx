'use client'

import type { DomainView } from '@commerce/core'
import type { DomainTargets } from '@commerce/core/domains'
import { permissions } from '@commerce/core/permissions'
import { PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@commerce/ui/shadcn/table'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import { domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import ConnectDomainDialog from './connect-domain-dialog'
import DomainListRow, { type DomainTree } from './domain-list-row'

type DomainsSettingsProps = {
  domains: DomainView[]
  /** An apex only redirects to its www on this server, so connecting one brings the www. */
  apexRedirectOnly: boolean
  /** Where records point, for the connect dialog's bare-domain guide. */
  targets: DomainTargets
}

/** A domain that sends its visitors on to the primary: Shopify nests these under it. */
const redirects = (d: DomainView) => !d.isPrimary && (d.redirectToPrimary || d.redirectOnly)

/**
 * Primary first with its redirecting domains under it (joined by tree lines), then every other
 * domain.
 */
function ordered(domains: DomainView[]): { domain: DomainView; tree: DomainTree }[] {
  const primary = domains.find((d) => d.isPrimary)
  if (!primary) return domains.map((domain) => ({ domain, tree: 'none' }))
  const children = domains.filter(redirects)
  return [
    { domain: primary, tree: children.length > 0 ? 'parent' : 'none' },
    ...children.map((domain, i) => ({
      domain,
      tree: i === children.length - 1 ? ('last' as const) : ('child' as const),
    })),
    ...domains
      .filter((d) => !d.isPrimary && !redirects(d))
      .map((domain) => ({ domain, tree: 'none' as const })),
  ]
}

/** Shopify's grey header cells, inset in the card with rounded ends. */
const HEAD_CELL =
  'h-8 bg-muted px-2 py-0 text-period font-medium text-muted-foreground first:rounded-l-lg last:rounded-r-lg'

/**
 * Settings → Domains, copied from Shopify: no intro line, Connect existing at the right of the
 * title, and one compact table (grey header row; the primary domain with its globe and Primary
 * badge; its redirecting domains joined to it by tree lines; Preview and Edit on hover).
 */
export default function DomainsSettings({
  domains,
  apexRedirectOnly,
  targets,
}: DomainsSettingsProps) {
  // Hooks
  const copy = useCopy(domainsContent)
  const { hasPermission } = usePermissions()
  const [connectOpen, setConnectOpen] = useState(false)

  // Render logic
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const rows = ordered(domains)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.title}
        actions={
          canManage ? (
            <Button variant="outline" onClick={() => setConnectOpen(true)}>
              <PlugConnect aria-hidden="true" />
              {copy.connect}
            </Button>
          ) : undefined
        }
      />

      <DataCard className="h-auto px-1.5 py-1">
        <Table className="border-separate border-spacing-0">
          <TableHeader>
            <TableRow className="border-0 hover:bg-transparent">
              <TableHead className={HEAD_CELL}>{copy.list.columns.domain}</TableHead>
              <TableHead className={`${HEAD_CELL} w-32`}>{copy.list.columns.status}</TableHead>
              <TableHead className={`${HEAD_CELL} w-20`}>
                <span className="sr-only">{copy.list.manage}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ domain, tree }) => (
              <DomainListRow key={domain.id} domain={domain} tree={tree} />
            ))}
          </TableBody>
        </Table>
      </DataCard>

      <ConnectDomainDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        apexRedirectOnly={apexRedirectOnly}
        targets={targets}
      />
    </div>
  )
}
