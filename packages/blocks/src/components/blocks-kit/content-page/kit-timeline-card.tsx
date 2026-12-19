import { TIMELINE } from './content-page-styles'
import type { TimelineEntry } from './kit-timeline'
import KitTimelineStatus from './kit-timeline-status'
import KitTimelineWords from './kit-timeline-words'

type KitTimelineCardProps = { entry: TimelineEntry }

/** One entry as a card, led by its time in large figures. */
export default function KitTimelineCard({ entry }: KitTimelineCardProps) {
  return (
    <li className={TIMELINE.cards.item}>
      {entry.when ? <p className={TIMELINE.cards.when}>{entry.when}</p> : null}
      <KitTimelineStatus status={entry.status} />
      <div className="min-w-0">
        <KitTimelineWords entry={entry} titleClass={TIMELINE.cards.title} />
      </div>
    </li>
  )
}
