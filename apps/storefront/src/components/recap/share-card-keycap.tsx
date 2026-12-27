import type { CSSProperties } from 'react'

type ShareCardKeycapProps = { value: string; label: string }

const KEY = '#2a2734'
const KEY_VIOLET = '#3a1e6b'
const KEY_EDGE = '#3a3646'
const KEY_BASE = '#050407'
const MUTED = '#a7a3b3'
const LEAN: CSSProperties = { transform: 'skewX(-9deg)', transformOrigin: 'bottom left' }

/** A stat on a keyboard key on the share card picture (inline styles for `next/og`). */
export default function ShareCardKeycap({ value, label }: ShareCardKeycapProps) {
  return (
    <div style={{ display: 'flex', position: 'relative', width: 320, height: 192 }}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 12,
          width: 320,
          height: 180,
          borderRadius: 20,
          background: KEY_BASE,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 320,
          height: 180,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '22px 24px',
          borderRadius: 20,
          border: `2px solid ${KEY_EDGE}`,
          background: `linear-gradient(180deg, ${KEY} 0%, ${KEY_VIOLET} 100%)`,
        }}
      >
        <div style={{ display: 'flex', fontSize: 56, fontWeight: 700, ...LEAN }}>{value}</div>
        <div
          style={{ display: 'flex', fontSize: 22, fontWeight: 700, letterSpacing: 2, color: MUTED }}
        >
          {label}
        </div>
      </div>
    </div>
  )
}
