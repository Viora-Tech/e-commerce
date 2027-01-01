'use client'

import type { Home } from '@commerce/ui/icons'
import { ArrowLeft, ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Spinner } from '@commerce/ui/shadcn/spinner'

/** One row of the link picker: Back, a category, a result or the pasted address. */
export type PickerEntry = {
  key: string
  kind: 'back' | 'category' | 'option' | 'paste'
  label: string
  icon?: typeof Home
  imageUrl?: string | null | undefined
  /** A category that opens a list of its own (the chevron). */
  drill?: boolean
  run: () => void
}

type LinkPickerListProps = {
  id: string
  entries: PickerEntry[]
  /** The keyboard-highlighted row. */
  activeIndex: number
  onHover: (index: number) => void
  /** "Online store" above the root rows. */
  section?: string | undefined
  /** "64 results" beside Back. */
  count?: string | undefined
  loading: boolean
  loadingLabel: string
  empty?: string | undefined
  /** Opens above the field when there is no room below (Shopify flips the same way). */
  above: boolean
}

/**
 * The floating list under (or over) the Link field, drawn like Shopify's URL picker: 2rem rows
 * with an icon or thumbnail, a chevron on categories, Back with the result count on drill-in.
 * Opens with a 100ms fade and a 0.3125rem rise away from the field.
 */
export default function LinkPickerList({
  id,
  entries,
  activeIndex,
  onHover,
  section,
  count,
  loading,
  loadingLabel,
  empty,
  above,
}: LinkPickerListProps) {
  // Render logic
  return (
    <div
      id={id}
      role="listbox"
      className={cn(
        'absolute inset-x-0 z-30 max-h-[18.75rem] overflow-y-auto overscroll-contain rounded-2xl bg-popover p-1.5 text-popover-foreground shadow-popover',
        'transition-[opacity,translate] duration-100 ease-out motion-reduce:transition-none starting:opacity-0',
        above
          ? 'bottom-full mb-1 starting:translate-y-[0.3125rem]'
          : 'top-full mt-1 starting:-translate-y-[0.3125rem]',
      )}
    >
      {section ? (
        <p className="px-2 pt-1 pb-1.5 text-body text-muted-foreground">{section}</p>
      ) : null}
      {entries.map((entry, i) => {
        const Icon = entry.kind === 'back' ? ArrowLeft : entry.icon
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the Link field owns the keys (arrows and Enter), as a combobox does
          <div
            key={entry.key}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === activeIndex}
            tabIndex={-1}
            // Keeps focus in the Link field, so its blur does not close the list first.
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(i)}
            onClick={entry.run}
            className={cn(
              'flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-body text-foreground transition-colors duration-100',
              i === activeIndex && 'bg-muted',
            )}
          >
            {entry.imageUrl ? (
              // biome-ignore lint/performance/noImgElement: a 1rem store thumbnail from our own media, no layout to optimise
              <img
                src={entry.imageUrl}
                alt=""
                className="size-4 shrink-0 rounded-sm border border-line object-cover"
              />
            ) : Icon ? (
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : null}
            <span
              className={cn(
                'min-w-0 flex-1 truncate',
                entry.kind === 'back' && 'text-muted-foreground',
              )}
            >
              {entry.label}
            </span>
            {entry.kind === 'back' && count ? (
              <span className="shrink-0 text-caption text-muted-foreground">
                {loading ? <Spinner className="size-3.5" /> : count}
              </span>
            ) : null}
            {entry.drill ? (
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>
        )
      })}
      {loading && entries.every((e) => e.kind === 'back' || e.kind === 'paste') ? (
        <div
          role="status"
          className="flex h-8 items-center justify-center"
          aria-label={loadingLabel}
        >
          <Spinner className="size-4 text-muted-foreground" />
        </div>
      ) : null}
      {!loading && empty ? (
        <p className="px-2 py-1.5 text-body text-muted-foreground">{empty}</p>
      ) : null}
    </div>
  )
}
