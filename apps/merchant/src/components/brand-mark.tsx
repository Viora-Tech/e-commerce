import Svg, { Path } from 'react-native-svg'
import { BRAND_MARK_BOX, BRAND_MARK_PATH } from '@/lib/brand-mark'

type BrandMarkProps = {
  /** Height in dp; the width follows the mark's own shape. */
  height: number
  color: string
}

const VIEW_BOX = Object.values(BRAND_MARK_BOX).join(' ')

/** The Koomerce logo. */
export default function BrandMark({ height, color }: BrandMarkProps) {
  return (
    <Svg
      width={(height * BRAND_MARK_BOX.width) / BRAND_MARK_BOX.height}
      height={height}
      viewBox={VIEW_BOX}
    >
      <Path d={BRAND_MARK_PATH} fill={color} />
    </Svg>
  )
}
