import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import KitScore from './kit-score'
import KitStars from './kit-stars'

export type KitRatingProps = {
  id?: string | undefined
  rating: number
  count: number
  showNumber: boolean
  showCount: boolean
  /** The count line in other words ([count] is the number); blank keeps the usual one. */
  countText?: string | undefined
  /** Big: a headline score ("4.9 / 5") over the stars; small: one line; huge: the full width's
   * biggest words, counting up over gold stars. */
  size: 'small' | 'big' | 'huge'
  alignment: 'left' | 'center'
  /** Of the huge size, the number or the stars and count alone. */
  part?: 'all' | 'number' | 'stars' | undefined
  editing?: boolean | undefined
}

/** A star rating: the store's (from the Reviews app) or a fixed one, with its number and count. */
export default function KitRating({
  id,
  rating,
  count,
  showNumber,
  showCount,
  countText,
  size,
  alignment,
  part,
  editing,
}: KitRatingProps) {
  // Early returns
  const value = Number.isFinite(rating) ? Math.min(5, Math.max(0, rating)) : 0
  if (value <= 0 && !editing) return null

  // Render logic
  const shown = (value > 0 ? value : 4.8).toFixed(1)
  const label = copy.rating.label(shown)
  const counted =
    showCount && count > 0
      ? countText?.trim()
        ? countText.replaceAll('[count]', count.toLocaleString('en-IN'))
        : copy.rating.count(count)
      : ''
  if (size === 'huge')
    return (
      <KitScore id={id} rating={Number(shown)} showNumber={showNumber} line={counted} part={part} />
    )

  return size === 'big' ? (
    <div
      data-block-id={id}
      className={cx(
        'flex flex-col gap-2',
        alignment === 'center' ? 'items-center text-center' : '',
      )}
    >
      {showNumber ? (
        <p className="font-(family-name:--font-heading) text-6xl text-(--foreground) leading-none">
          {shown}
          <span className={`text-2xl ${BK.muted}`}> {copy.rating.outOf}</span>
        </p>
      ) : null}
      <KitStars rating={Number(shown)} size={22} label={label} />
      {counted ? <p className={`text-sm ${BK.muted}`}>{counted}</p> : null}
    </div>
  ) : (
    <div
      data-block-id={id}
      className={cx(
        'flex items-center gap-2 text-sm',
        alignment === 'center' ? 'justify-center' : '',
      )}
    >
      <KitStars rating={Number(shown)} label={label} />
      {showNumber ? <span className="text-(--foreground)">{shown}</span> : null}
      {counted ? <span className={BK.muted}>{counted}</span> : null}
    </div>
  )
}
