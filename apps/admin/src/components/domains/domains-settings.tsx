'use client'

import type { DomainView } from '@commerce/core'
import type { DomainTargets } from '@commerce/core/domains'
import { permissions } from '@commerce/core/permissions'
import { ExternalLink, Globe, PlugConnect, Settings } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useState } from 'react'
import ActionMenu from '@/components/layout/action-menu'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import SettingsTable from '@/components/settings/settings-table'
import SettingsTableCell from '@/components/settings/settings-table-cell'
import SettingsTableRow from '@/components/settings/settings-table-row'
import { domainEdgeContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { routes } from '@/lib/routes'
import ConnectDomainDialog from './connect-domain-dialog'
import DomainStatusBadge from './domain-status-badge'

type DomainsSettingsProps = {
  domains: DomainView[]
  /** An apex only redirects to its www on this server, so connecting one brings the www. */
  apexRedirectOnly: boolean
  /** Where records point, for the connect dialog's bare-domain guide. */
  targets: DomainTargets
}

/** A domain that sends its visitors on to the primary: Shopify nests these under it. */
const redirects = (d: DomainView) => !d.isPrimary && (d.redirectToPrimary || d.redirectOnly)

/** Primary first with its redirecting domains under it, then every other domain. */
function ordered(domains: DomainView[]): { domain: DomainView; nested: boolean }[] {
  const primary = domains.find((d) => d.isPrimary)
  if (!primary) return domains.map((domain) => ({ domain, nested: false }))
  return [
    { domain: primary, nested: false },
    ...domains.filter(redirects).map((domain) => ({ domain, nested: true })),
    ...domains
      .filter((d) => !d.isPrimary && !redirects(d))
      .map((domain) => ({ domain, nested: false })),
  ]
}

/** Settings → Domains, as Shopify's: one table of every domain, primary first, and Connect existing. */
export default function DomainsSettings({
  domains,
  apexRedirectOnly,
  targets,
}: DomainsSettingsProps) {
  // Hooks
  const copy = useCopy(domainsContent)
  const { hasPermission } = usePermissions()
  const edge = useCopy(domainEdgeContent)
  const [connectOpen, setConnectOpen] = useState(false)

  // Helpers
  /** The quiet line under a domain: what it still needs, or why it is not live. */
  const domainLine = (d: DomainView): string | null => {
    if (d.heldElsewhere) return edge.held
    if (d.sslStatus === 'failed' && d.error) return d.error
    if (d.kind === 'custom' && d.status === 'pending') return copy.list.addRecords
    if (d.kind === 'platform' && !d.isPrimary) return copy.list.platform
    return null
  }

  // Render logic
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const rows = ordered(domains)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.title}
        subtitle={copy.intro}
        actions={
          canManage ? (
            <Button variant="outline" onClick={() => setConnectOpen(true)}>
              <PlugConnect aria-hidden="true" />
              {copy.connect}
            </Button>
          ) : undefined
        }
      />

      <SettingsTable
        actions
        columns={[{ label: copy.list.columns.domain }, { label: copy.list.columns.status }]}
      >
        {rows.map(({ domain: d, nested }) => {
          const line = domainLine(d)
          const failed = d.heldElsewhere || (d.sslStatus === 'failed' && d.error)
          return (
            <SettingsTableRow key={d.id} href={routes.settings.domain(d.id)}>
              <SettingsTableCell>
                <span className={nested ? 'ml-6 flex gap-2 border-l pl-3' : 'flex gap-2'}>
                  {nested ? null : (
                    <Globe
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <Link
                        href={routes.settings.domain(d.id)}
                        className="truncate text-body-strong text-ink-strong hover:underline"
                      >
                        {d.hostname}
                      </Link>
                      {d.isPrimary ? (
                        <StatusChip variant="outline" dot={false}>
                          {copy.list.isPrimary}
                        </StatusChip>
                      ) : null}
                    </span>
                    {line ? (
                      <span
                        className={`text-caption ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
                      >
                        {line}
                      </span>
                    ) : null}
                  </span>
                </span>
              </SettingsTableCell>
              <SettingsTableCell>
                <DomainStatusBadge domain={d} />
              </SettingsTableCell>
              <SettingsTableCell className="w-12 text-right">
                <ActionMenu
                  label={copy.list.actions(d.hostname)}
                  items={[
                    {
                      label: copy.list.preview,
                      icon: ExternalLink,
                      href: `https://${d.hostname}`,
                      newTab: true,
                      hidden: d.status !== 'active',
                    },
                    {
                      label: copy.list.details,
                      icon: Settings,
                      href: routes.settings.domain(d.id),
                    },
                  ]}
                />
              </SettingsTableCell>
            </SettingsTableRow>
          )
        })}
      </SettingsTable>

      <ConnectDomainDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        apexRedirectOnly={apexRedirectOnly}
        targets={targets}
      />
    </div>
  )
}
