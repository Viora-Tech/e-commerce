import { useFormatPaise } from '../../money-format'
import { PREVIEW } from './blocks-header-styles'

type BlocksMiniPriceProps = { price: number | null; was: number | null }

/** A small row's price, with the price it was and how much less it is now when it is on offer. */
export default function BlocksMiniPrice({ price, was }: BlocksMiniPriceProps) {
  // Hooks
  const format = useFormatPaise()

  // Early returns
  if (price === null) return null

  // Render logic
  const off = was !== null && was > price ? Math.round(((was - price) / was) * 100) : 0

  return (
    <span className={PREVIEW.price}>
      {format(price)}
      {was !== null && off > 0 ? (
        <>
          <s className={PREVIEW.was}>{format(was)}</s>
          <span className={PREVIEW.off}>-{off}%</span>
        </>
      ) : null}
    </span>
  )
}
