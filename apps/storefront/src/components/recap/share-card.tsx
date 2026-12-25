import type { RecapContent } from '@/data/recap'

export type ShareCardData = {
  format: 'story' | 'square'
  year: number
  /** Only when the customer left "Show my first name" on. */
  name: string | null
  orders: number
  items: number
  topPercent: number | null
  badges: string[]
  photo: string | null
  storeName: string
}

type ShareCardProps = { card: ShareCardData; copy: RecapContent; font: string }

const INK = '#08060c'
const GOLD = '#f0c674'
const TEXT = '#f6f1e9'
const MUTED = '#a69cb8'
const VIOLET = '#c9b0f2'

/*
 * The share card picture (Figma 1457:596 story, 1457:621 square), drawn on the server by
 * `next/og`. That renderer reads inline styles only (no Tailwind, no grid), so this one file
 * styles with objects. Never money: orders, items, the rank and badges only.
 */
export default function ShareCard({ card, copy, font }: ShareCardProps) {
  // Helpers
  const story = card.format === 'story'
  const c = copy.card
  const stats = [
    { value: String(card.orders), label: c.orders(card.orders) },
    { value: String(card.items), label: c.items(card.items) },
    ...(card.topPercent ? [{ value: c.top(card.topPercent), label: c.topLabel }] : []),
  ]

  // Render logic
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: `linear-gradient(180deg, #341a5a 0%, #140c22 52%, ${INK} 100%)`,
        color: TEXT,
        fontFamily: font,
        padding: story ? '110px 90px 100px' : '80px 80px',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: story ? 140 : 420,
          top: story ? 560 : 200,
          width: 800,
          height: 800,
          borderRadius: 800,
          background:
            'radial-gradient(circle at center, rgba(155,111,224,0.42) 0%, rgba(155,111,224,0) 70%)',
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', fontSize: story ? 34 : 28, fontWeight: 700, color: TEXT }}>
          {card.storeName}
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: story ? 24 : 22,
            fontWeight: 700,
            letterSpacing: 5,
            color: GOLD,
            border: `2px solid rgba(240,198,116,0.5)`,
            borderRadius: 999,
            padding: '10px 24px',
          }}
        >
          {story ? c.eyebrow(card.year) : c.eyebrowSquare(card.year)}
        </div>
      </div>

      {story ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 90 }}>
          <div
            style={{
              display: 'flex',
              fontSize: 96,
              fontWeight: 700,
              lineHeight: 1,
              letterSpacing: -3,
            }}
          >
            {c.headline(card.name)}
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 96,
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: -3,
              color: GOLD,
            }}
          >
            {c.headline2}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 70 }}>
          {c.squareLine(card.orders, card.items).map((line, i) => (
            <div
              key={line}
              style={{
                display: 'flex',
                fontSize: 120,
                fontWeight: 700,
                lineHeight: 1,
                letterSpacing: -4,
                color: i === 0 ? TEXT : VIOLET,
              }}
            >
              {line}
            </div>
          ))}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          flex: 1,
          alignItems: 'center',
          justifyContent: story ? 'center' : 'flex-end',
        }}
      >
        {card.photo ? (
          // biome-ignore lint/performance/noImgElement: drawn by next/og into a PNG, not a page.
          <img
            src={card.photo}
            alt=""
            width={story ? 760 : 460}
            height={story ? 760 : 460}
            style={{ objectFit: 'contain', transform: 'rotate(-12deg)' }}
          />
        ) : null}
      </div>

      {story ? (
        <div style={{ display: 'flex', gap: 24, marginBottom: 40 }}>
          {stats.map((s) => (
            <div
              key={s.label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                padding: '28px 30px',
                borderRadius: 36,
                border: '2px solid rgba(255,255,255,0.12)',
                background: 'rgba(255,255,255,0.06)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontSize: 72,
                  fontWeight: 700,
                  color: GOLD,
                  lineHeight: 1,
                }}
              >
                {s.value}
              </div>
              <div style={{ display: 'flex', fontSize: 28, color: MUTED, marginTop: 10 }}>
                {s.label}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 16 }}>
          {card.badges.map((b, i) => (
            <div
              key={b}
              style={{
                display: 'flex',
                fontSize: story ? 30 : 26,
                fontWeight: 700,
                padding: '14px 28px',
                borderRadius: 999,
                color: i === 0 ? INK : TEXT,
                background: i === 0 ? GOLD : 'rgba(255,255,255,0.08)',
                border: i === 0 ? 'none' : '2px solid rgba(255,255,255,0.16)',
              }}
            >
              {b}
            </div>
          ))}
        </div>
        {story ? null : (
          <div style={{ display: 'flex', fontSize: 26, color: MUTED }}>
            {card.topPercent ? c.top(card.topPercent) : ''}
          </div>
        )}
      </div>
    </div>
  )
}
