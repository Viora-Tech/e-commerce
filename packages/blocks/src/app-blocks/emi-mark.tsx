import { useId } from 'react'

type EmiMarkProps = {
  /** "0%" only for a plan that adds nothing to the price; "EMI" for every other. */
  text: string
  /** A small tag on the mark ("EMI" under "0%"). */
  tag?: string | undefined
}

/** How far each copy of the letters sits behind the face, in the drawing's own units. */
const DEPTH = [4, 3, 2, 1]

/** The raised letters on a stand at the banner's start, in the theme's brand colour. Decoration. */
export default function EmiMark({ text, tag }: EmiMarkProps) {
  // Hooks
  const face = useId()

  // Render logic
  const size = text.length > 2 ? 34 : 42

  return (
    <svg className="emi-mark" viewBox="0 0 100 80" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={face} x1="0" y1="0" x2="0" y2="1">
          <stop className="emi-mark__light" />
          <stop className="emi-mark__mid" offset="1" />
        </linearGradient>
      </defs>
      <ellipse className="emi-mark__base" cx="50" cy="68" rx="44" ry="10" />
      <ellipse className="emi-mark__rim" cx="50" cy="63" rx="44" ry="10" />
      <ellipse className="emi-mark__top" cx="50" cy="62" rx="36" ry="7" />
      <g className="emi-mark__text" textAnchor="middle" transform="rotate(-6 50 40)">
        {DEPTH.map((d) => (
          <text key={d} className="emi-mark__depth" x={50 + d} y={48 + d} fontSize={size}>
            {text}
          </text>
        ))}
        <text
          x="50"
          y="48"
          fontSize={size}
          fill={`url(#${face})`}
          stroke="#ffffff"
          strokeWidth="0.8"
        >
          {text}
        </text>
      </g>
      {tag ? (
        <g className="emi-mark__text" textAnchor="middle" transform="rotate(-6 68 62)">
          <rect className="emi-mark__tag" x="48" y="53" width="40" height="18" rx="5" />
          <text className="emi-mark__tag-text" x="68" y="66.5" fontSize="12.5">
            {tag}
          </text>
        </g>
      ) : null}
    </svg>
  )
}
