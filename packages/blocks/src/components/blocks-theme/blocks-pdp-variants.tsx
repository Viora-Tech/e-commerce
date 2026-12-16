'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { variantImageUrls } from '../../product-gallery-order'
import type { ProductDetail } from '../../types'
import Picture from '../picture'
import BlocksCardHint from './blocks-card-hint'
import { swatchColour } from './blocks-card-swatches'
import BlocksNoProductHint from './blocks-no-product-hint'
import BlocksPdpPickerLit from './blocks-pdp-picker-lit'
import { FINE, VARIANTS } from './blocks-pdp-styles'
import { isColourOption, valueBuyable, variantFor } from './blocks-pdp-variant-match'
import { useProductScope } from './blocks-product-scope'
import { BK } from './blocks-theme-styles'

export type VariantPickerStyle = 'buttons' | 'dropdown' | 'swatches' | 'soft'

type BlocksPdpVariantsProps = {
  /** Swatches paint colour options as dots; other options stay buttons. */
  look?: VariantPickerStyle | undefined
  /** Hairline pills, and round swatches of the variant's own picture with an accent ring. */
  fine?: boolean | undefined
  editing?: boolean | undefined
}

/** A value's own picture: the first one of a variant that has it. */
const pictureOf = (product: ProductDetail, valueId: string) => {
  const urls = product.variants
    .filter((v) => v.optionValueIds.includes(valueId))
    .flatMap((v) => variantImageUrls(v))
  return product.images.find((i) => i.url === urls[0])
}

/**
 * The variant picker: each option as buttons, a dropdown, or (for a colour option) swatches.
 * A value that cannot be bought with the others kept is struck through but can still be picked.
 */
export default function BlocksPdpVariants({
  look = 'buttons',
  fine = false,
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
  if (!product) return editing ? <BlocksNoProductHint /> : null
  const options = product.options.filter((o) => o.values.length > 0)
  if (product.variants.length <= 1 || options.length === 0)
    return editing ? <BlocksCardHint text={copy.hints.oneVariant} /> : null
  if (look === 'soft') return <BlocksPdpPickerLit />

  return (
    <div className={VARIANTS.root} data-slot="variant-picker">
      {options.map((option) => {
        const chosen = option.values.find((v) => variant?.optionValueIds.includes(v.id))
        const swatches = look === 'swatches' && isColourOption(option.name)
        return (
          <fieldset key={option.id} className={fine ? FINE.option : VARIANTS.option}>
            <legend className={fine ? FINE.legend : VARIANTS.legend}>
              {fine ? <span className={FINE.name}>{option.name}</span> : option.name}
              {chosen ? (
                <span className={fine ? FINE.chosen : VARIANTS.chosen}>
                  {fine ? chosen.value : `: ${chosen.value}`}
                </span>
              ) : null}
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
              <div className={fine && swatches ? FINE.swatches : VARIANTS.buttons}>
                {option.values.map((v) => {
                  const on = v.id === chosen?.id
                  const gone = !valueBuyable(product, variant, option.id, v.id)
                  const colour = swatches ? swatchColour(v.value) : null
                  const picture = fine && swatches ? pictureOf(product, v.id) : undefined
                  return swatches ? (
                    <button
                      key={v.id}
                      type="button"
                      title={v.value}
                      aria-label={v.value}
                      aria-pressed={on}
                      className={
                        fine
                          ? `${FINE.swatch} ${on ? FINE.swatchOn : 'border-(--border)!'} ${gone ? FINE.swatchGone : ''} ${BK.focus}`
                          : `${VARIANTS.swatch} ${on ? 'border-(--foreground)' : 'border-(--border)'} ${gone ? 'opacity-50' : ''} ${BK.focus}`
                      }
                      onClick={() => handlePick(option.id, v.id)}
                    >
                      <span
                        className={fine ? FINE.fill : VARIANTS.swatchFill}
                        style={colour && !picture ? { background: colour } : undefined}
                      >
                        {picture ? (
                          <Picture image={picture} alt="" sizes="2.25rem" fill ariaHidden />
                        ) : colour ? null : (
                          v.value.slice(0, 1)
                        )}
                      </span>
                    </button>
                  ) : (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={on}
                      className={
                        fine
                          ? `${FINE.button} ${on ? VARIANTS.on : VARIANTS.off} ${gone ? FINE.gone : ''} ${gone && !on ? FINE.goneOff : ''} ${BK.focus}`
                          : `${VARIANTS.button} ${on ? VARIANTS.on : VARIANTS.off} ${gone ? VARIANTS.gone : ''} ${BK.focus}`
                      }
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
