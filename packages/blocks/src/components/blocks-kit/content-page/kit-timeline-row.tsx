import Icon from '../../icon'
import { TIMELINE } from './content-page-styles'
import type { TimelineEntry } from './kit-timeline'
import KitTimelineStatus from './kit-timeline-status'
import KitTimelineWords from './kit-timeline-words'

type KitTimelineRowProps = {
  entry: TimelineEntry
  /** The same time as the row above it: said once. */
  again: boolean
}

const L = TIMELINE.line

/** One entry down the line: its time, its mark and its card. */
export default function KitTimelineRow({ entry, again }: KitTimelineRowProps) {
  // Render logic
  const { status } = entry

  return (
    <li className={`${L.item} ${again ? L.again : ''}`}>
      <span aria-hidden="true" className={`${L.thread.base} ${L.thread[status]}`} />
      {entry.when ? (
        <p className={again ? 'sr-only' : `${L.when} ${status === 'done' ? TIMELINE.quiet : ''}`}>
          {entry.when}
        </p>
      ) : null}
      <span aria-hidden="true" className={`${L.mark} ${L.markOf[status]}`}>
        {status === 'done' ? <Icon name="check" size={12} /> : null}
        {status === 'now' ? <span className={TIMELINE.dot} /> : null}
      </span>
      <div className={`${L.card} ${status === 'now' ? L.cardNow : ''}`}>
        <span className={L.meta}>
          <KitTimelineStatus status={status} />
        </span>
        <KitTimelineWords entry={entry} titleClass={L.title} />
      </div>
    </li>
  )
}
