'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useState } from 'react'
import SearchField from '@/components/fields/search-field'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import StatusChip from '@/components/layout/status-chip'
import ProductThumb from '@/components/products/product-thumb'
import { customizeContent } from '@/data/customize'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { searchLinkTargets, searchLiveTargets } from '@/lib/customize-link-targets'
import type { LinkTarget } from '@/lib/customize-links'
import type { ResourceKind } from '@/lib/customize-resource'
import { formatPaise } from '@/lib/money'

type SelectResourceDialogProps = {
  open: boolean
  kind: ResourceKind
  /** The store address of the one chosen now (`/products/<handle>`), ticked when listed. */
  current: string | null
  /**
   * Only the ones the store shows, for choosing what the canvas previews: a draft's page is a
   * 404. Left out for a setting, which may name a draft ahead of its launch; it is marked then.
   */
  liveOnly?: boolean | undefined
  onClose: () => void
  onSelect: (target: LinkTarget) => void
}

/** How long typing must pause before the server is asked. */
const SEARCH_DELAY_MS = 200

/**
 * Picks one product, collection, page or blog post (Figma 1307:12090): search, rows with a picture, the name
 * and a grey detail (a collection's product count, a product's price, a page's address), one
 * choice on the right, then Select. Used by product and collection settings and by "Change" on
 * the preview. Arrow keys move the choice; nothing changes until Select.
 */
export default function SelectResourceDialog({
  open,
  kind,
  current,
  liveOnly = false,
  onClose,
  onSelect,
}: SelectResourceDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.selectResource)
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<LinkTarget[] | null>(null)
  const [picked, setPicked] = useState<LinkTarget | null>(null)

  // Each opening starts over: the search empty and the current one chosen.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setPicked(null)
  }, [open])

  useEffect(() => {
    if (!open) return
    let active = true
    setRows(null)
    const timer = window.setTimeout(
      () => {
        const search = liveOnly ? searchLiveTargets : searchLinkTargets
        search(kind, query).then(
          (found) => active && setRows(found),
          () => active && setRows([]),
        )
      },
      query ? SEARCH_DELAY_MS : 0,
    )
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [open, query, kind, liveOnly])

  // Helpers
  const detailOf = (target: LinkTarget): string | null => {
    if (target.productCount !== undefined) return copy.products(target.productCount)
    if (target.pricePaise != null) return formatPaise(target.pricePaise, locale)
    return kind === 'page' || kind === 'article' ? target.href : null
  }

  // Event handlers
  const handlePick = (href: unknown) => setPicked(rows?.find((r) => r.href === href) ?? null)

  const handleSelect = () => {
    if (picked) onSelect(picked)
    onClose()
  }

  // Render logic
  const chosen = picked?.href ?? current

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent panel className="h-[min(85svh,32rem)]">
        <DialogHeader className="gap-3">
          <DialogTitle>{copy.title[kind]}</DialogTitle>
          <SearchField
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy.search[kind]}
            aria-label={copy.search[kind]}
          />
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-3">
          {rows === null ? (
            <div className="flex h-32 items-center justify-center text-muted-foreground">
              <Spinner className="size-5" />
              <span className="sr-only">{copy.loading}</span>
            </div>
          ) : null}
          {rows?.length === 0 ? (
            <p className="py-10 text-center text-body text-muted-foreground">{copy.empty[kind]}</p>
          ) : null}
          {rows && rows.length > 0 ? (
            <RadioGroup
              value={chosen}
              onValueChange={handlePick}
              aria-label={copy.title[kind]}
              className="gap-0.5"
            >
              {rows.map((target) => {
                const detail = detailOf(target)
                return (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control.
                  <label
                    key={target.id}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-150 hover:bg-muted/60 motion-reduce:transition-none',
                      target.href === chosen && 'bg-muted hover:bg-muted',
                    )}
                  >
                    {kind === 'page' ? null : <ProductThumb url={target.imageUrl ?? null} />}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body font-medium text-foreground">
                        {target.title}
                      </span>
                      {detail ? (
                        <span className="truncate text-xs text-muted-foreground tabular-nums">
                          {detail}
                        </span>
                      ) : null}
                    </span>
                    {target.notLive ? (
                      <StatusChip>{copy.notLive[target.notLive]}</StatusChip>
                    ) : null}
                    <RadioGroupItem
                      value={target.href}
                      className="data-checked:border-foreground data-checked:bg-foreground dark:data-checked:bg-foreground [&_[data-slot=radio-group-indicator]>span]:bg-background"
                    />
                  </label>
                )
              })}
            </RadioGroup>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button type="button" disabled={!picked} onClick={handleSelect}>
            {copy.select}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
