'use client'

import type { DomainView } from '@commerce/core'
import { Globe, Store } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import SettingsCard from '@/components/settings/settings-card'
import { domainEdgeContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'

type DomainTargetCardProps = {
  domain: DomainView
  /** Shows "Change" beside the type (manage permission, and a type that can change). */
  canChange: boolean
  onChange: () => void
}

/** Shopify's "Domain target and type": where the domain leads and whether it is primary, redirects or is an alias. */
export default function DomainTargetCard({ domain, canChange, onChange }: DomainTargetCardProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail)
  const edge = useCopy(domainEdgeContent)

  // Render logic
  const type = domain.isPrimary
    ? copy.target.primary
    : domain.redirectToPrimary || domain.redirectOnly
      ? copy.target.redirecting
      : copy.target.alias
  const note = domain.isPrimary
    ? copy.traffic.primaryHelp
    : domain.redirectOnly
      ? edge.apexRedirects(`www.${domain.hostname}`)
      : null

  return (
    <SettingsCard
      title={copy.target.heading}
      description={copy.target.help}
      bodyClassName="flex flex-col divide-y"
    >
      <TargetRow icon={<Store aria-hidden="true" className="size-4" />} label={copy.target.target}>
        {copy.target.onlineStore}
      </TargetRow>
      <TargetRow
        icon={<Globe aria-hidden="true" className="size-4" />}
        label={copy.target.type}
        note={note}
        action={
          canChange ? (
            <Button variant="outline" size="sm" onClick={onChange}>
              {copy.target.change}
            </Button>
          ) : null
        }
      >
        {type}
      </TargetRow>
    </SettingsCard>
  )
}

type TargetRowProps = {
  icon: ReactNode
  label: string
  children: ReactNode
  note?: string | null
  action?: ReactNode
}

function TargetRow({ icon, label, children, note, action }: TargetRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 text-muted-foreground">{icon}</span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-strong text-ink-strong">{label}</span>
          <span className="text-body text-muted-foreground">{children}</span>
          {note ? <span className="text-caption text-muted-foreground">{note}</span> : null}
        </div>
      </div>
      {action}
    </div>
  )
}
