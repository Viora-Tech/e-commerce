type ShareCardTagsProps = { badges: string[]; size: number }

const INK = '#0b0a0f'
const TEXT = '#ffffff'
const KEY = '#2a2734'

/** The share card's short badges ("Pulsar fan", "Night owl"): the first white, the rest dark. */
export default function ShareCardTags({ badges, size }: ShareCardTagsProps) {
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', maxWidth: 520 }}>
      {badges.map((b, i) => (
        <div
          key={b}
          style={{
            display: 'flex',
            fontSize: size,
            fontWeight: 700,
            letterSpacing: 2,
            textTransform: 'uppercase',
            padding: '10px 20px',
            borderRadius: 8,
            color: i === 0 ? INK : TEXT,
            background: i === 0 ? TEXT : KEY,
          }}
        >
          {b}
        </div>
      ))}
    </div>
  )
}
