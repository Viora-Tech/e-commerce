'use client'

import type { DomainView } from '@commerce/core'
import { Eye, Globe, LinkIcon, Pencil } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { TableCell } from '@commerce/ui/shadcn/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import LinkRow from '@/components/table/link-row'
import { domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import DomainStatusBadge from './domain-status-badge'

/**
 * Where the row sits in Shopify's domain tree: `parent` is the primary with redirecting domains
 * under it, `child` and `last` are those domains (`last` ends the line), `none` stands alone.
 */
export type DomainTree = 'none' | 'parent' | 'child' | 'last'

type DomainListRowProps = {
  domain: DomainView
  tree: DomainTree
}

/** Cell sides: rounded ends so the hover fill reads as one pill, as on Shopify. */
const CELL = 'h-9.5 px-2 py-1.5 first:rounded-l-lg last:rounded-r-lg'

/** The tree line's x: the centre of the parent's 1.5rem icon tile, after 0.5rem of padding. */
const LINE = 'pointer-events-none absolute left-5 border-muted-foreground/40'

type IconLinkProps = {
  label: string
  href: string
  newTab?: boolean
  children: ReactNode
}

/** A hover action on the row (Preview, Edit): an icon button named by its tooltip. */
function IconLink({ label, href, newTab, children }: IconLinkProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 rounded-full text-muted-foreground"
            aria-label={label}
            nativeButton={false}
            render={
              <Link
                href={href}
                target={newTab ? '_blank' : undefined}
                rel={newTab ? 'noreferrer' : undefined}
              />
            }
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * One row of Settings → Domains, as Shopify draws it: a compact 2.375rem line with the domain's
 * glyph, the hostname and its Primary badge, the status pill, and Preview + Edit on hover. A
 * redirecting domain hangs off the primary by a rounded tree line and wears a link glyph.
 */
export default function DomainListRow({ domain, tree }: DomainListRowProps) {
  // Hooks
  const copy = useCopy(domainsContent)

  // Render logic
  const nested = tree === 'child' || tree === 'last'
  const href = routes.settings.domain(domain.id)
  const Glyph = nested ? LinkIcon : Globe

  return (
    <LinkRow href={href} className="border-0 hover:bg-muted/60">
      <TableCell className={cn(CELL, 'relative')}>
        {tree === 'parent' ? (
          <span
            aria-hidden="true"
            className={cn(LINE, 'top-[calc(50%+0.75rem)] bottom-0 border-l')}
          />
        ) : null}
        {nested ? (
          <span
            aria-hidden="true"
            className={cn(LINE, 'top-0 h-1/2 w-3 rounded-bl-md border-b border-l')}
          />
        ) : null}
        {tree === 'child' ? (
          <span aria-hidden="true" className={cn(LINE, 'top-1/2 bottom-0 border-l')} />
        ) : null}
        <span className={cn('flex min-w-0 items-center gap-2', nested && 'pl-6')}>
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-card"
          >
            <Glyph className={cn('size-4', nested ? 'text-muted-foreground' : 'text-ink-strong')} />
          </span>
          <Link href={href} className="truncate text-body text-ink-strong hover:underline">
            {domain.hostname}
          </Link>
          {domain.isPrimary ? (
            <StatusChip
              variant="outline"
              dot={false}
              className="h-6.5 rounded-lg px-2 text-body font-normal text-foreground"
            >
              {copy.list.isPrimary}
            </StatusChip>
          ) : null}
        </span>
      </TableCell>
      <TableCell className={CELL}>
        <DomainStatusBadge domain={domain} variant="pill" />
      </TableCell>
      <TableCell className={cn(CELL, 'text-right')}>
        <span className="inline-flex items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
          {domain.status === 'active' ? (
            <IconLink label={copy.list.preview} href={`https://${domain.hostname}`} newTab>
              <Eye aria-hidden="true" />
            </IconLink>
          ) : null}
          <IconLink label={copy.list.details} href={href}>
            <Pencil aria-hidden="true" />
          </IconLink>
        </span>
      </TableCell>
    </LinkRow>
  )
}
