import { cx } from '../../slot-types'
import Icon from '../icon'

export type KitStarsProps = {
  /** 0 to 5; rounded to the nearest half. */
  rating: number
  /** Star size in px. */
  size?: number | undefined
  /** Read out instead of the stars ("Rated 4.8 out of 5"). */
  label: string
}

/** Five stars, full, half or empty, in the theme's accent colour. Decorative; `label` is read. */
export default function KitStars({ rating, size = 16, label }: KitStarsProps) {
  // Render logic
  const rounded = Math.round(Math.min(5, Math.max(0, rating)) * 2) / 2
  const full = Math.floor(rounded)
  const half = rounded > full

  return (
    <span role="img" aria-label={label} className="inline-flex items-center gap-0.5">
      {Array.from({ length: 5 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: star positions never reorder.
          key={i}
          aria-hidden
          className={cx('relative inline-flex', i < full ? 'text-(--primary)' : 'text-(--border)')}
        >
          <Icon name="star" size={size} />
          {half && i === full ? (
            <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden text-(--primary)">
              <Icon name="star" size={size} />
            </span>
          ) : null}
        </span>
      ))}
    </span>
  )
}
