'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { SWATCH } from './blocks-card-styles'

type BlocksCardSwatchesProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  /** The most dots before "+N". */
  max?: number | undefined
  size?: keyof typeof SWATCH.sizes | undefined
  shape?: keyof typeof SWATCH.shapes | undefined
}

/** Colour names a dot can paint; any other value shows its first letter on the muted surface. */
const NAMED = new Set(
  'black white grey gray silver red maroon blue navy skyblue green olive lime teal cyan pink purple violet lavender yellow gold orange coral brown tan beige ivory cream khaki charcoal'.split(
    ' ',
  ),
)
const ALIAS: Record<string, string> = { cream: '#f3ead7', charcoal: '#36454f', ivory: '#fffff0' }

/** The CSS colour for a value ("Navy Blue" → navy), or null to draw its letter. */
export const swatchColour = (value: string): string | null => {
  const words = value
    .toLowerCase()
    .split(/[\s/-]+/)
    .filter(Boolean)
  const joined = words.join('')
  const hit = NAMED.has(joined) ? joined : words.find((w) => NAMED.has(w))
  return hit ? (ALIAS[hit] ?? hit) : null
}

/** The product's colours as small dots (its colour option's values), up to a set number. */
export default function BlocksCardSwatches({
  blockId,
  editing = false,
  max = 5,
  size = 'small',
  shape = 'circle',
}: BlocksCardSwatchesProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null
  const values = product === 'sample' ? copy.sample.swatches : (product.swatches ?? [])
  if (values.length === 0) return null

  // Render logic
  const limit = Math.max(1, Math.min(12, Math.round(max)))
  const shown = values.slice(0, limit)
  const dot = `${SWATCH.dot} ${SWATCH.sizes[size] ?? SWATCH.sizes.small} ${SWATCH.shapes[shape] ?? SWATCH.shapes.circle}`

  return (
    <div
      data-block-id={blockId}
      className={SWATCH.row}
      role="img"
      aria-label={copy.swatches.label(values.join(', '))}
    >
      {shown.map((value) => {
        const colour = swatchColour(value)
        return (
          <span
            key={value}
            title={value}
            className={dot}
            style={colour ? { background: colour } : undefined}
          >
            {colour ? null : value.slice(0, 1)}
          </span>
        )
      })}
      {values.length > limit ? (
        <span className={SWATCH.more}>{copy.swatches.more(values.length - limit)}</span>
      ) : null}
    </div>
  )
}
