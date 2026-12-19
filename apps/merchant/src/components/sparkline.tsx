import { useState } from 'react'
import { type LayoutChangeEvent, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg'
import { useTheme } from '@/hooks/use-theme'

type SparklineProps = { values: number[] }

type Point = { x: number; y: number }

/** Height of the graph in dp (3.875rem in the design). */
const HEIGHT = 62
/** Room for the line's thickness and the dot at its end. */
const PAD = 6

function pointsFor(values: number[], width: number): Point[] {
  if (values.length < 2 || width <= 0) return []
  const max = Math.max(...values, 1)
  const step = (width - PAD) / (values.length - 1)
  return values.map((v, i) => ({ x: i * step, y: PAD + (HEIGHT - PAD * 2) * (1 - v / max) }))
}

/** A smooth path through the points (Catmull-Rom turned into cubic curves), never below zero. */
function pathFor(pts: Point[]): string {
  const keep = (y: number) => Math.min(HEIGHT - PAD, Math.max(PAD, y))
  let d = `M ${pts[0]?.x ?? 0} ${pts[0]?.y ?? 0}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    if (!p0 || !p1 || !p2 || !p3) continue
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = keep(p1.y + (p2.y - p0.y) / 6)
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = keep(p2.y - (p3.y - p1.y) / 6)
    d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${p2.x} ${p2.y}`
  }
  return d
}

/** Today's sales by hour up to now (Figma V2): a line, a soft fill and a dot at this hour. */
export default function Sparkline({ values }: SparklineProps) {
  // Hooks
  const { colors } = useTheme()
  const [width, setWidth] = useState(0)

  // Event handlers
  const handleLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)

  // Render logic
  const pts = pointsFor(values, width)
  const end = pts[pts.length - 1]
  const line = end ? pathFor(pts) : ''

  return (
    <View onLayout={handleLayout} style={{ height: HEIGHT }} className="w-full">
      {end ? (
        <Svg width={width} height={HEIGHT}>
          <Defs>
            <LinearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.graph} stopOpacity="0.28" />
              <Stop offset="1" stopColor={colors.graph} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Path d={`${line} L ${end.x} ${HEIGHT} L 0 ${HEIGHT} Z`} fill="url(#sales-fill)" />
          <Path d={line} stroke={colors.graph} strokeWidth={2} fill="none" strokeLinecap="round" />
          <Circle
            cx={end.x}
            cy={end.y}
            r={4}
            fill={colors.graph}
            stroke={colors.surface}
            strokeWidth={2}
          />
        </Svg>
      ) : null}
    </View>
  )
}
