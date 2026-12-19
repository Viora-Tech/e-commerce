import type { ReactNode } from 'react'
import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import { TIMELINE } from './content-page-styles'
import KitTimelineCard from './kit-timeline-card'
import KitTimelineRow from './kit-timeline-row'

export type TimelineStatus = 'done' | 'now' | 'planned'
export type TimelineEntry = {
  when: string
  title: string
  /** Sanitised rich text. */
  text: ReactNode
  status: TimelineStatus
  picture?: { url?: string; alt?: string } | undefined
  link: string | null
  linkLabel: string
}

type KitTimelineProps = {
  entries: TimelineEntry[]
  layout: 'cards' | 'line'
  /** A small line under it ("Plans can change"). */
  note: string
}

/** What was done, what is being done and what comes next: cards in a row, or down one line. */
export default function KitTimeline({ entries, layout, note }: KitTimelineProps) {
  // Early returns
  if (entries.length === 0) return null

  // Render logic
  const keyed = entries.map((entry, i) => ({ key: `${i}-${entry.when}-${entry.title}`, entry, i }))

  return (
    <div data-slot="timeline" className="w-full">
      {layout === 'cards' ? (
        <ol className={TIMELINE.cards.list} aria-label={copy.ui.timeline}>
          {keyed.map(({ key, entry }) => (
            <KitTimelineCard key={key} entry={entry} />
          ))}
        </ol>
      ) : (
        <ol className={TIMELINE.line.list} aria-label={copy.ui.timeline}>
          {keyed.map(({ key, entry, i }) => (
            <KitTimelineRow key={key} entry={entry} again={entries[i - 1]?.when === entry.when} />
          ))}
        </ol>
      )}
      {note ? <p className={TIMELINE.note}>{note}</p> : null}
    </div>
  )
}
