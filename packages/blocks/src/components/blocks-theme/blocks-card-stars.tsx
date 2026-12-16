import { RATING } from './blocks-card-styles'

type BlocksCardStarsProps = {
  /** Out of five. */
  rating: number
  /** Filled stars in the theme's accent colour instead of the text colour. */
  accent?: boolean | undefined
}

const STAR =
  'M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95L12 2.5z'

const Row = () => (
  <>
    {[0, 1, 2, 3, 4].map((i) => (
      <svg key={i} viewBox="0 0 24 24" className={RATING.star} fill="currentColor" aria-hidden>
        <path d={STAR} />
      </svg>
    ))}
  </>
)

/** Five stars filled to the rating (a muted row with the filled share laid over it). */
export default function BlocksCardStars({ rating, accent = false }: BlocksCardStarsProps) {
  // Render logic
  const share = `${Math.min(100, Math.max(0, (rating / 5) * 100))}%`

  return (
    <span className={RATING.stars} aria-hidden="true">
      <Row />
      <span className={accent ? RATING.accentFill : RATING.fill} style={{ width: share }}>
        <Row />
      </span>
    </span>
  )
}
