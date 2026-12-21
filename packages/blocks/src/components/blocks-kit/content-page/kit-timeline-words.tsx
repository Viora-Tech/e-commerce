import Icon from '../../icon'
import Picture from '../../picture'
import { TIMELINE } from './content-page-styles'
import type { TimelineEntry } from './kit-timeline'

type KitTimelineWordsProps = { entry: TimelineEntry; titleClass: string }

/** An entry's title, text, picture and link, the same in both layouts. */
export default function KitTimelineWords({ entry, titleClass }: KitTimelineWordsProps) {
  // Render logic
  const quiet = entry.status === 'done' ? TIMELINE.quiet : ''

  return (
    <>
      {entry.title ? (
        <h3 className={`${titleClass} ${quiet} wrap-anywhere`}>{entry.title}</h3>
      ) : null}
      <div className={TIMELINE.text}>{entry.text}</div>
      {entry.picture?.url ? (
        <Picture
          image={{ ...entry.picture, url: entry.picture.url, alt: entry.picture.alt ?? '' }}
          alt={entry.picture.alt ?? ''}
          fill
          placeholder={false}
          sizes="(min-width: 80rem) 80rem, 100vw"
          className={TIMELINE.picture}
        />
      ) : null}
      {entry.link && entry.linkLabel ? (
        <a href={entry.link} className={TIMELINE.link}>
          {entry.linkLabel}
          <Icon name="arrow" size={14} />
        </a>
      ) : null}
    </>
  )
}
