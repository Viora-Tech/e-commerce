import { KitScoreNumber } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { SCORE } from './review-styles'

export type KitScoreProps = {
  id?: string | undefined
  /** 0 to 5, one decimal. */
  rating: number
  showNumber: boolean
  /** The line under the stars, already filled in; blank draws none. */
  line: string
  /** Only the number, or only the stars and the line, to place beside each other. */
  part?: 'all' | 'number' | 'stars' | undefined
}

/** The Rating at its biggest: a headline score that counts up over exactly filled gold stars. */
export default function KitScore({ id, rating, showNumber, line, part = 'all' }: KitScoreProps) {
  // Render logic
  const shown = rating.toFixed(1)
  const stars = '★'.repeat(5)

  const split = part === 'number' || part === 'stars'

  return (
    <div data-block-id={id} className={split ? SCORE.part : SCORE.box}>
      <div
        // Beside the number, the stars say nothing new.
        {...(part === 'stars'
          ? { 'aria-hidden': true }
          : { role: 'img', 'aria-label': copy.rating.label(shown) })}
        className={split ? SCORE.part : 'flex flex-col items-center gap-2'}
      >
        {showNumber && part !== 'stars' ? (
          <span aria-hidden="true" className={SCORE.line}>
            <KitScoreNumber value={shown} className={split ? SCORE.giant : SCORE.number} />
            <span className={SCORE.outOf}>{copy.rating.outOf}</span>
          </span>
        ) : null}
        {part === 'number' ? null : (
          <span aria-hidden="true" className={SCORE.stars}>
            <span className={SCORE.starsBase}>{stars}</span>
            <span className={SCORE.starsFill} style={{ width: `${(rating / 5) * 100}%` }}>
              {stars}
            </span>
          </span>
        )}
      </div>
      {line && part !== 'number' ? (
        <p className={split ? SCORE.partCount : SCORE.count}>{line}</p>
      ) : null}
    </div>
  )
}
