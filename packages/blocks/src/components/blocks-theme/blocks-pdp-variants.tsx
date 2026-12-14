'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import BlocksCardHint from './blocks-card-hint'
import { swatchColour } from './blocks-card-swatches'
import { VARIANTS } from './blocks-pdp-styles'
import { isColourOption, valueBuyable, variantFor } from './blocks-pdp-variant-match'
import { useProductScope } from './blocks-product-scope'
import { BK } from './blocks-theme-styles'

export type VariantPickerStyle = 'buttons' | 'dropdown' | 'swatches'

type BlocksPdpVariantsProps = {
  /** Swatches paint colour options as dots; other options stay buttons. */
  look?: VariantPickerStyle | undefined
  editing?: boolean | undefined
}

/**
 * The variant picker: each option as buttons, a dropdown, or (for a colour option) swatches.
 * A value that cannot be bought with the others kept is struck through but can still be picked.
 */
export default function BlocksPdpVariants({
  look = 'buttons',
  editing = false,
}: BlocksPdpVariantsProps) {
  // Hooks
  const { product, variant, pick } = useProductScope()

  // Event handlers
  const handlePick = (optionId: string, valueId: string) => {
    if (!product) return
    const next = variantFor(product, variant, optionId, valueId)
    if (next) pick(next.id)
  }

  // Early returns
  if (!product) return editing ? <BlocksCardHint text={copy.hints.noProduct} /> : null
  const options = product.options.filter((o) => o.values.length > 0)
  if (product.variants.length <= 1 || options.length === 0)
    return editing ? <BlocksCardHint text={copy.hints.oneVariant} /> : null

  return (
    <div className={VARIANTS.root} data-slot="variant-picker">
      {options.map((option) => {
        const chosen = option.values.find((v) => variant?.optionValueIds.includes(v.id))
        const swatches = look === 'swatches' && isColourOption(option.name)
        return (
          <fieldset key={option.id} className={VARIANTS.option}>
            <legend className={VARIANTS.legend}>
              {option.name}
              {chosen ? <span className={VARIANTS.chosen}>: {chosen.value}</span> : null}
            </legend>
            {look === 'dropdown' ? (
              <select
                className={`${VARIANTS.select} ${BK.focus}`}
                value={chosen?.id ?? ''}
                aria-label={option.name}
                onChange={(e) => handlePick(option.id, e.target.value)}
              >
                {option.values.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.value}
                    {valueBuyable(product, variant, option.id, v.id) ? '' : ` (${copy.ui.soldOut})`}
                  </option>
                ))}
              </select>
            ) : (
              <div className={VARIANTS.buttons}>
                {option.values.map((v) => {
                  const on = v.id === chosen?.id
                  const gone = !valueBuyable(product, variant, option.id, v.id)
                  const colour = swatches ? swatchColour(v.value) : null
                  return swatches ? (
                    <button
                      key={v.id}
                      type="button"
                      title={v.value}
                      aria-label={v.value}
                      aria-pressed={on}
                      className={`${VARIANTS.swatch} ${on ? 'border-(--foreground)' : 'border-(--border)'} ${gone ? 'opacity-50' : ''} ${BK.focus}`}
                      onClick={() => handlePick(option.id, v.id)}
                    >
                      <span
                        className={VARIANTS.swatchFill}
                        style={colour ? { background: colour } : undefined}
                      >
                        {colour ? null : v.value.slice(0, 1)}
                      </span>
                    </button>
                  ) : (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={on}
                      className={`${VARIANTS.button} ${on ? VARIANTS.on : VARIANTS.off} ${gone ? VARIANTS.gone : ''} ${BK.focus}`}
                      onClick={() => handlePick(option.id, v.id)}
                    >
                      {v.value}
                    </button>
                  )
                })}
              </div>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}
