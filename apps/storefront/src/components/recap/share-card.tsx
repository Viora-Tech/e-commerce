import type { RecapContent } from '@/data/recap'

export type ShareCardData = {
  format: 'story' | 'square'
  year: number
  /** Only when the customer left "Show my first name" on. */
  name: string | null
  orders: number
  /** Days of the year with an order, for the ring (0 = 1 January). */
  orderDays: number[]
  daysInYear: number
  /** The shopper type ("Night Owl"), when the story has one. */
  type: string | null
  /** The up to three stats the customer picked; never money. */
  stats: { value: string; label: string }[]
  storeName: string
  /** Where friends get their own ("waimers.in/recap"). */
  site: string
}

type ShareCardProps = { card: ShareCardData; copy: RecapContent; font: string }

const INK = '#0c0b10'
const TEXT = '#ffffff'
const MUTED = '#8e8a99'
const LINE = '#2a2733'
const LILAC = '#a26bff'

/** The ring's marks for an SVG drawn at `size`: short grey per day, long violet per order day. */
function ringMarks(card: ShareCardData, size: number) {
  const orders = new Set(card.orderDays)
  const c = size / 2
  const r = size * 0.31
  return Array.from({ length: card.daysInYear }, (_, d) => {
    const on = orders.has(d)
    const a = (d / card.daysInYear) * 2 * Math.PI - Math.PI / 2
    const [r1, r2] = on ? [r * 0.9, r * 1.4] : [r * 0.95, r * 1.08]
    return {
      key: d,
      on,
      x1: c + r1 * Math.cos(a),
      y1: c + r1 * Math.sin(a),
      x2: c + r2 * Math.cos(a),
      y2: c + r2 * Math.sin(a),
    }
  })
}

/*
 * The share card picture (Figma 8 "06 Share"): the year as a ring of days with the order count in
 * the middle, the name and shopper type, and the three stats the customer picked. Drawn on the
 * server by `next/og`, which reads inline styles only (no Tailwind, no grid). Never money.
 */
export default function ShareCard({ card, copy, font }: ShareCardProps) {
  // Render logic
  const story = card.format === 'story'
  const ring = story ? 820 : 470
  const r = ring * 0.31
  const marks = ringMarks(card, ring)
  return (
    <div
      style={{
        width: 1080,
        height: story ? 1920 : 1080,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        background: INK,
        color: TEXT,
        fontFamily: font,
        padding: story ? '96px 90px 110px' : '60px 70px',
      }}
    >
      <div
        style={{
          display: 'flex',
          width: '100%',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', fontSize: story ? 40 : 32, fontWeight: 600 }}>
          {card.storeName}
        </div>
        <div style={{ display: 'flex', fontSize: story ? 30 : 26, color: MUTED }}>{card.site}</div>
      </div>

      <div
        style={{
          display: 'flex',
          position: 'relative',
          width: ring,
          height: ring,
          marginTop: story ? 110 : 20,
        }}
      >
        <svg width={ring} height={ring} viewBox={`0 0 ${ring} ${ring}`} aria-hidden>
          <circle cx={ring / 2} cy={ring / 2} r={r} fill="none" stroke={LINE} strokeWidth={3} />
          {marks.map((m) => (
            <line
              key={m.key}
              x1={m.x1}
              y1={m.y1}
              x2={m.x2}
              y2={m.y2}
              stroke={m.on ? LILAC : 'rgba(142,138,153,0.7)'}
              strokeWidth={m.on ? (story ? 6 : 4) : story ? 2.4 : 1.6}
              strokeLinecap={m.on ? 'round' : 'butt'}
            />
          ))}
        </svg>
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: ring,
            height: ring,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{ display: 'flex', fontSize: story ? 190 : 110, fontWeight: 600, lineHeight: 1 }}
          >
            {String(card.orders)}
          </div>
          <div style={{ display: 'flex', fontSize: story ? 38 : 26, color: MUTED }}>
            {copy.card.orders(card.orders)}
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          marginTop: story ? 70 : 20,
          fontSize: story ? 84 : 56,
          fontWeight: 600,
          letterSpacing: story ? -2.5 : -1.5,
        }}
      >
        {copy.card.title(card.name, card.year)}
      </div>
      {card.type ? (
        <div style={{ display: 'flex', marginTop: 10, fontSize: story ? 40 : 28, color: LILAC }}>
          {card.type}
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          width: '100%',
          marginTop: 'auto',
          paddingTop: story ? 44 : 28,
          borderTop: `2px solid ${LINE}`,
        }}
      >
        {card.stats.map((s) => (
          <div key={s.label} style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: story ? 60 : 44, fontWeight: 600 }}>
              {s.value}
            </div>
            <div style={{ display: 'flex', fontSize: story ? 30 : 24, color: MUTED, marginTop: 6 }}>
              {s.label}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
