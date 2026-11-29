import { cn } from '@commerce/ui/lib/utils'
import { ChevronDown } from '@commerce/ui/icons'
import type { ComponentType, ReactNode } from 'react'
import RelativeTime from './relative-time'

export type TimelineTone = 'neutral' | 'success' | 'danger' | 'pending'

export type TimelineItem = {
  id: string
  title: ReactNode
  detail?: ReactNode
  /** When it happened; shown as a relative time unless `time` replaces it. */
  at?: Date | string | null
  /** Text in place of the relative time ("Pending", a formatted date). */
  time?: ReactNode
  icon?: ComponentType<{ className?: string }>
  tone?: TimelineTone
  /** Keep the title's line breaks (notes). */
  preserveLines?: boolean
}

export type TimelineGroup = { key: string; label: string; items: TimelineItem[] }

type TimelineProps = {
  /**
   * rail: icon markers on a vertical line (order history, activity).
   * steps: done / pending dots (a process such as a return).
   * compact: a small dot, the label and its time on one line.
   */
  variant?: 'rail' | 'steps' | 'compact'
  /** Rail only: one line per event, time on the right, the detail folded behind a chevron. */
  dense?: boolean
  items?: TimelineItem[]
  /** Items grouped under sticky day labels ("Today", "Yesterday"). */
  groups?: TimelineGroup[]
  className?: string
}

type EntryProps = { item: TimelineItem }

const MARKER_TONE: Record<TimelineTone, string> = {
  neutral: 'text-muted-foreground',
  success: 'text-success',
  danger: 'text-destructive',
  pending: 'text-muted-foreground-soft',
}

const STEP_DOT: Record<TimelineTone, string> = {
  neutral: 'bg-muted-foreground',
  success: 'bg-success',
  danger: 'bg-danger',
  pending: 'border border-border-strong bg-card',
}

function When({ item, className }: EntryProps & { className?: string }) {
  if (item.time !== undefined) return <span className={className}>{item.time}</span>
  if (!item.at) return null
  return <RelativeTime value={item.at} className={className} />
}

function RailEntry({ item }: EntryProps) {
  const Icon = item.icon
  return (
    <li className="relative">
      <span
        className={cn(
          'absolute -left-9 top-0 flex size-6 items-center justify-center rounded-full border border-border bg-card',
          MARKER_TONE[item.tone ?? 'neutral'],
        )}
        aria-hidden="true"
      >
        {Icon ? (
          <Icon className="size-3.5" />
        ) : (
          <span className="size-1.5 rounded-full bg-current" />
        )}
      </span>
      <p className={cn('text-body', item.preserveLines ? 'whitespace-pre-wrap' : 'font-medium')}>
        {item.title}
      </p>
      <When item={item} className="text-caption font-normal text-muted-foreground" />
      {item.detail ? <p className="text-caption text-muted-foreground">{item.detail}</p> : null}
    </li>
  )
}

/* One line per event (Shopify's order timeline): the title in regular weight, the time on the
   right, and any detail behind a chevron. */
function DenseRailEntry({ item }: EntryProps) {
  const Icon = item.icon
  const marker = (
    <span
      className={cn(
        'absolute -left-[1.9rem] top-0.5 flex size-5 items-center justify-center rounded-full border border-border bg-card',
        MARKER_TONE[item.tone ?? 'neutral'],
      )}
      aria-hidden="true"
    >
      {Icon ? <Icon className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}
    </span>
  )
  const time = (
    <When
      item={item}
      className="ml-auto shrink-0 text-caption font-normal text-muted-foreground tabular-nums"
    />
  )
  const title = (
    <span
      className={cn('min-w-0 text-body', item.preserveLines ? 'whitespace-pre-wrap' : 'truncate')}
    >
      {item.title}
    </span>
  )
  if (!item.detail) {
    return (
      <li className="relative flex items-start gap-3">
        {marker}
        {title}
        {time}
      </li>
    )
  }
  return (
    <li className="relative">
      {marker}
      <details className="group/entry">
        <summary className="flex cursor-pointer list-none items-start gap-1 [&::-webkit-details-marker]:hidden">
          {title}
          <ChevronDown
            className="mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform group-open/entry:rotate-180"
            aria-hidden="true"
          />
          <span className="flex-1" />
          {time}
        </summary>
        <p className="mt-1 text-caption text-muted-foreground">{item.detail}</p>
      </details>
    </li>
  )
}

function StepEntry({ item }: EntryProps) {
  const tone = item.tone ?? 'neutral'
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', STEP_DOT[tone])}
      />
      <span className="flex flex-col">
        <span
          className={cn(
            'text-body',
            tone === 'pending' ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {item.title}
        </span>
        <When item={item} className="text-caption text-muted-foreground" />
      </span>
    </li>
  )
}

function CompactEntry({ item }: EntryProps) {
  return (
    <li className="flex items-center gap-3 text-body">
      <span
        className="relative z-1 size-1.5 shrink-0 rounded-full bg-muted-foreground"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">{item.title}</span>
      <When item={item} className="shrink-0 text-caption text-muted-foreground tabular-nums" />
    </li>
  )
}

function Rail({ items, dense }: { items: TimelineItem[]; dense: boolean }) {
  const Entry = dense ? DenseRailEntry : RailEntry
  return (
    <ol
      className={cn(
        'relative ml-3 flex flex-col border-l border-border pl-6',
        dense ? 'gap-3' : 'gap-4',
      )}
    >
      {items.map((item) => (
        <Entry key={item.id} item={item} />
      ))}
    </ol>
  )
}

/* Compact dots are joined by a hairline, Figma "Activity". */
const COMPACT_LIST =
  'relative flex flex-col gap-3 before:absolute before:top-2 before:bottom-2 before:left-[0.1875rem] before:w-px before:bg-border'

function Entries({
  variant,
  items,
  dense = false,
}: {
  variant: 'rail' | 'steps' | 'compact'
  items: TimelineItem[]
  dense?: boolean
}) {
  if (variant === 'rail') return <Rail items={items} dense={dense} />
  const Entry = variant === 'steps' ? StepEntry : CompactEntry
  return (
    <ol className={variant === 'compact' ? COMPACT_LIST : 'flex flex-col gap-3'}>
      {items.map((item) => (
        <Entry key={item.id} item={item} />
      ))}
    </ol>
  )
}

/** The one timeline: order history, activity feeds and step-by-step progress. */
export default function Timeline({
  variant = 'rail',
  dense = false,
  items = [],
  groups,
  className,
}: TimelineProps) {
  // Early returns
  if (groups) {
    return (
      <div className={cn('flex flex-col gap-5', className)}>
        {groups.map((g) => (
          <section key={g.key}>
            <p className="sticky top-[var(--detail-header-height,0rem)] z-1 bg-card py-1 text-caption text-muted-foreground">
              {g.label}
            </p>
            <div className="mt-2">
              <Entries variant={variant} items={g.items} dense={dense} />
            </div>
          </section>
        ))}
      </div>
    )
  }

  return (
    <div className={className}>
      <Entries variant={variant} items={items} dense={dense} />
    </div>
  )
}
