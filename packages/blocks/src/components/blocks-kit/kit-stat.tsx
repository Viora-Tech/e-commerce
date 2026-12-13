import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitStatProps = {
  id?: string | undefined
  /** The figure as written ("12k", "4.9", "48 h"). */
  value: string
  label: string
  alignment: 'left' | 'center'
  size: 'medium' | 'large'
}

/** One number and what it counts ("12k players"), for a row of stats in a Group. */
export default function KitStat({ id, value, label, alignment, size }: KitStatProps) {
  // Render logic
  return (
    <div
      data-block-id={id}
      className={cx(
        'flex flex-col gap-1',
        alignment === 'center' ? 'items-center text-center' : '',
      )}
    >
      <p
        className={cx(
          'font-(family-name:--font-heading) text-(--foreground) leading-none',
          size === 'large' ? 'text-5xl md:text-6xl' : 'text-3xl md:text-4xl',
        )}
      >
        {value}
      </p>
      {label ? <p className={`text-sm ${BK.muted}`}>{label}</p> : null}
    </div>
  )
}
