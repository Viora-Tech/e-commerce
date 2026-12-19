import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import Icon from '../../icon'
import { TIMELINE } from './content-page-styles'
import type { TimelineStatus } from './kit-timeline'

type KitTimelineStatusProps = { status: TimelineStatus }

/** Shipped, In progress or Planned, as a small label. */
export default function KitTimelineStatus({ status }: KitTimelineStatusProps) {
  return (
    <span className={TIMELINE.chip[status]}>
      {status === 'done' ? <Icon name="check" size={10} /> : null}
      {status === 'now' ? <span aria-hidden="true" className={TIMELINE.dot} /> : null}
      {copy.ui.status[status]}
    </span>
  )
}
