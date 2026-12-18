import { useState } from 'react'
import { type LayoutChangeEvent, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { colors } from '@/lib/theme'

type SparklineProps = { values: number[] }

/** Height of the line in dp (2.875rem in the design). */
const HEIGHT = 46
const PAD = 2

/** A smooth path through the points (Catmull-Rom turned into cubic curves). */
function pathFor(values: number[], width: number): string {
  if (values.length < 2 || width <= 0) return ''
  const max = Math.max(...values, 1)
  const step = width / (values.length - 1)
  const pts = values.map((v, i) => ({ x: i * step, y: PAD + (HEIGHT - PAD * 2) * (1 - v / max) }))
  let d = `M ${pts[0]?.x ?? 0} ${pts[0]?.y ?? 0}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    if (!p0 || !p1 || !p2 || !p3) continue
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${p2.x} ${p2.y}`
  }
  return d
}

/** Today's sales by hour as a thin line (Figma P1 card). */
export default function Sparkline({ values }: SparklineProps) {
  // Hooks
  const [width, setWidth] = useState(0)

  // Event handlers
  const handleLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)

  // Render logic
  const d = pathFor(values, width)

  return (
    <View onLayout={handleLayout} style={{ height: HEIGHT }} className="w-full">
      {d ? (
        <Svg width={width} height={HEIGHT}>
          <Path d={d} stroke={colors.ink} strokeWidth={1.5} fill="none" strokeLinecap="round" />
        </Svg>
      ) : null}
    </View>
  )
}
