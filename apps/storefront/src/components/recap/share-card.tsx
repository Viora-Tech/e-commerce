import type { CSSProperties } from 'react'
import type { RecapContent } from '@/data/recap'
import ShareCardKeycap from './share-card-keycap'
import ShareCardTags from './share-card-tags'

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
  /** Where friends get their own ("waimers.in/recap"). */
  site: string
}

type ShareCardProps = { card: ShareCardData; copy: RecapContent; font: string }

const INK = '#0b0a0f'
const VIOLET = '#7b2cf5'
const LILAC = '#a26bff'
const TEXT = '#ffffff'

/** The heavy face leans like Archivo Black Italic (the renderer has no italic face to load). */
const LEAN: CSSProperties = { transform: 'skewX(-9deg)', transformOrigin: 'bottom left' }

/*
 * The share card picture (Figma 7d: 1476:1242 story, square), drawn on the server by `next/og`.
 * That renderer reads inline styles only (no Tailwind, no grid), so this one file styles with
 * objects. Never money: orders, items, the rank and badges only.
 */
export default function ShareCard({ card, copy, font }: ShareCardProps) {
  // Helpers
  const story = card.format === 'story'
  const c = copy.card
  const width = 1080
  const height = story ? 1920 : 1080
  const panelLeft = story ? 600 : 540
  const panelBottom = story ? 1760 : 1080

  // Render logic
  return (
    <div
      style={{
        width,
        height,
        display: 'flex',
        position: 'relative',
        background: INK,
        color: TEXT,
        fontFamily: font,
        overflow: 'hidden',
      }}
    >
      {/* The violet panel on the right, with darker stripes and the product photo. */}
      <div
        style={{
          position: 'absolute',
          left: panelLeft,
          top: 0,
          width: width - panelLeft,
          height: panelBottom,
          display: 'flex',
          background: VIOLET,
          overflow: 'hidden',
        }}
      >
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: 120 + i * 110,
              top: -200,
              width: 70,
              height: panelBottom + 400,
              background: `rgba(11,10,15,${0.1 + i * 0.06})`,
              transform: 'rotate(14deg)',
            }}
          />
        ))}
      </div>
      {card.photo ? (
        // biome-ignore lint/performance/noImgElement: drawn by next/og into a PNG, not a page.
        <img
          src={card.photo}
          alt=""
          width={story ? 620 : 520}
          height={story ? 620 : 520}
          style={{
            position: 'absolute',
            left: story ? 480 : 520,
            top: story ? 960 : 400,
            objectFit: 'contain',
            transform: 'rotate(10deg)',
          }}
        />
      ) : null}

      {/* The words on the dark side. */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          width: panelLeft,
          height: panelBottom,
          padding: story ? '110px 0 0 64px' : '70px 0 0 60px',
        }}
      >
        <div
          style={{
            display: 'flex',
            fontSize: story ? 40 : 34,
            fontWeight: 700,
            textTransform: 'uppercase',
            ...LEAN,
          }}
        >
          {card.storeName}
        </div>
        {story ? (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                display: 'flex',
                marginTop: 110,
                fontSize: 36,
                fontWeight: 700,
                letterSpacing: 6,
                color: LILAC,
                textTransform: 'uppercase',
              }}
            >
              {c.my(card.name, card.year)}
            </div>
            <div
              style={{
                display: 'flex',
                fontSize: 440,
                fontWeight: 700,
                lineHeight: 0.9,
                letterSpacing: -20,
                ...LEAN,
              }}
            >
              {String(card.orders)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 40, ...LEAN }}>
              {c.storyLines(card.orders, card.items).map((line) => (
                <div
                  key={line}
                  style={{
                    display: 'flex',
                    fontSize: 92,
                    fontWeight: 700,
                    lineHeight: 0.95,
                    letterSpacing: -2,
                  }}
                >
                  {line}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24, marginTop: 120 }}>
              {card.topPercent ? (
                <ShareCardKeycap
                  value={c.topShort(card.topPercent)}
                  label={c.ofStore(card.storeName)}
                />
              ) : null}
              <ShareCardTags badges={card.badges} size={28} />
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 90, ...LEAN }}>
              {card.topPercent
                ? c
                    .topShort(card.topPercent)
                    .split(' ')
                    .map((line) => (
                      <div
                        key={line}
                        style={{
                          display: 'flex',
                          fontSize: 210,
                          fontWeight: 700,
                          lineHeight: 0.9,
                          letterSpacing: -8,
                        }}
                      >
                        {line}
                      </div>
                    ))
                : [String(card.orders), c.squareOrders(card.orders)].map((line, i) => (
                    <div
                      key={line}
                      style={{
                        display: 'flex',
                        fontSize: i === 0 ? 300 : 110,
                        fontWeight: 700,
                        lineHeight: 0.9,
                        letterSpacing: i === 0 ? -12 : -3,
                      }}
                    >
                      {line}
                    </div>
                  ))}
            </div>
            <div
              style={{
                display: 'flex',
                marginTop: 70,
                maxWidth: 420,
                fontSize: 34,
                fontWeight: 700,
                letterSpacing: 4,
                lineHeight: 1.3,
                textTransform: 'uppercase',
              }}
            >
              {card.topPercent
                ? c.squareOf(card.storeName, card.year)
                : c.storyLines(card.orders, card.items).slice(1).join(' ')}
            </div>
            <div
              style={{
                display: 'flex',
                position: 'absolute',
                left: 0,
                bottom: 70,
                fontSize: 30,
                fontWeight: 700,
                color: LILAC,
              }}
            >
              {card.site}
            </div>
          </div>
        )}
      </div>

      {story ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: panelBottom,
            width,
            height: height - panelBottom,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 80px 0 64px',
          }}
        >
          <div style={{ display: 'flex', fontSize: 36, fontWeight: 700 }}>
            {c.seeYours(card.site)}
          </div>
          <div
            style={{
              display: 'flex',
              width: 140,
              height: 84,
              background: VIOLET,
              transform: 'skewX(-20deg)',
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
