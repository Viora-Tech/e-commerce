import { blocksKitContent as copy } from '../../data/blocks-kit'
import KitScoreNumber from './kit-score-number'
import { SCORE } from './review-styles'

export type KitScoreProps = {
  id?: string | undefined
  /** 0 to 5, one decimal. */
  rating: number
  showNumber: boolean
  /** The line under the stars, already filled in; blank draws none. */
  line: string
}

/** The Rating at its biggest: a headline score that counts up over exactly filled gold stars. */
export default function KitScore({ id, rating, showNumber, line }: KitScoreProps) {
  // Render logic
  const shown = rating.toFixed(1)
  const stars = '★'.repeat(5)

  return (
    <div data-block-id={id} className={SCORE.box}>
      <div
        role="img"
        aria-label={copy.rating.label(shown)}
        className="flex flex-col items-center gap-2"
      >
        {showNumber ? (
          <span aria-hidden="true" className={SCORE.line}>
            <KitScoreNumber value={shown} className={SCORE.number} />
            <span className={SCORE.outOf}>{copy.rating.outOf}</span>
          </span>
        ) : null}
        <span aria-hidden="true" className={SCORE.stars}>
          <span className={SCORE.starsBase}>{stars}</span>
          <span className={SCORE.starsFill} style={{ width: `${(rating / 5) * 100}%` }}>
            {stars}
          </span>
        </span>
      </div>
      {line ? <p className={SCORE.count}>{line}</p> : null}
    </div>
  )
}
