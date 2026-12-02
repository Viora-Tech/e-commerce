'use client'

import type { DomainView } from '@commerce/core'
import { Globe, InfoIcon, Store } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import type { ReactNode } from 'react'
import SettingsCard from '@/components/settings/settings-card'
import { domainEdgeContent, domainStatusCardContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'

type DomainTargetCardProps = {
  domain: DomainView
  /** Shows "Change" beside the type (manage permission, and a type that can change). */
  canChange: boolean
  onChange: () => void
}

/**
 * Shopify's "Domain target and type": a section heading outside the card with an info tooltip,
 * then a card with where the domain leads and whether it is primary, redirects or is an alias
 * (Change opens the type dialog).
 */
export default function DomainTargetCard({ domain, canChange, onChange }: DomainTargetCardProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail)
  const edge = useCopy(domainEdgeContent)
  const status = useCopy(domainStatusCardContent)

  // Render logic
  const type = domain.isPrimary
    ? copy.target.primary
    : domain.redirectToPrimary || domain.redirectOnly
      ? copy.target.redirecting
      : copy.target.alias
  const note = domain.redirectOnly ? edge.apexRedirects(`www.${domain.hostname}`) : null

  return (
    <section className="flex flex-col gap-3 pt-2">
      <h2 className="flex items-center gap-1.5 text-card-title text-ink-strong">
        {copy.target.heading}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={status.targetInfo}
                className="flex rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            <InfoIcon aria-hidden="true" className="size-4" />
          </TooltipTrigger>
          <TooltipContent className="max-w-64">{copy.target.help}</TooltipContent>
        </Tooltip>
      </h2>
      <SettingsCard bodyClassName="flex flex-col divide-y">
        <TargetRow
          icon={<Store aria-hidden="true" className="size-4" />}
          label={copy.target.target}
        >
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
    </section>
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
