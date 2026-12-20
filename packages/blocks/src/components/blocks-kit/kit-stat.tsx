import { KitScoreNumber } from '@commerce/blocks/parts'
import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitStatProps = {
  id?: string | undefined
  /** The figure as written ("12k", "4.9", "48 h"). */
  value: string
  label: string
  alignment: 'left' | 'center'
  size: 'medium' | 'large' | 'figure'
  /** Small words either side of the number ("24-" and "hrs"). */
  before?: string | undefined
  after?: string | undefined
}

const SIZE = {
  medium: 'text-3xl md:text-4xl',
  large: 'text-5xl md:text-6xl',
  /** Bold and tight, growing with the window; a plain number counts up when it is first seen. */
  figure: 'text-[clamp(2rem,1.3rem+2.6vw,4rem)] font-bold tracking-[-0.04em]',
}
const SIDE = 'text-[0.45em] leading-none font-semibold tracking-[0.02em] text-(--muted-foreground)'

/** One number and what it counts ("12k players"), for a row of stats in a Group. */
export default function KitStat({
  id,
  value,
  label,
  alignment,
  size,
  before,
  after,
}: KitStatProps) {
  // Render logic
  const counts = size === 'figure' && /^\d+(\.\d+)?$/.test(value)
  // A word stands apart from the number, a sign ("+", "%") against it.
  const apart = (after?.trim().length ?? 0) > 2 ? ' ms-[0.3em]!' : ''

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
          SIZE[size] ?? SIZE.medium,
        )}
      >
        {before ? <span className={SIDE}>{before}</span> : null}
        {counts ? <KitScoreNumber value={value} className="" /> : value}
        {after ? <span className={`${SIDE}${apart}`}>{after}</span> : null}
      </p>
      {label ? (
        <p className={`${size === 'figure' ? 'text-[0.8125rem]' : 'text-sm'} ${BK.muted}`}>
          {label}
        </p>
      ) : null}
    </div>
  )
}
