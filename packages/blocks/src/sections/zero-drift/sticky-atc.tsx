import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { GLASS_BAR } from '../../components/blocks-kit/product-page-styles'
import ProductSectionHint from '../../components/sections/zero-drift/product-section-hint'
import StickyAtc from '../../components/sticky-atc'
import { stickyAtcContent as copy } from '../../data/zero-drift/sticky-atc'
import type { SectionMetadata } from '../dynamic'
import { inlineText } from '../inline-fields'

export type StickyAtcProps = {
  placement: 'corner' | 'bar'
  look?: 'solid' | 'glass' | undefined
  /** Inline copy: a string, or Puck's inline editor node on the canvas. */
  addLabel: ReactNode
  soldOutLabel: ReactNode
}

/**
 * sections/sticky-atc.liquid. No section frame: the bar is fixed to the viewport, so a
 * padded band around it would only leave a gap in the page. It needs the product being
 * viewed (`SectionMetadata.product`) and renders nothing without one (a hint in the editor); on the storefront the
 * product route binds `productActions.addToCart`, in Customize the button stays inert.
 */
export function stickyAtcSection(): ComponentConfig {
  return {
    label: copy.label,
    fields: {
      placement: { type: 'select', label: copy.placementLabel, options: copy.placements },
      // Added later with no default: a bar saved before it stays solid.
      look: { type: 'select', label: copy.lookLabel, options: copy.looks, unset: 'solid' },
      addLabel: inlineText(copy.addLabelField),
      soldOutLabel: inlineText(copy.soldOutLabelField),
    },
    defaultProps: { ...copy.defaults },
    render: ({ puck, placement, look, addLabel, soldOutLabel }) => {
      const meta = (puck?.metadata ?? {}) as SectionMetadata
      // Like the other product sections: nothing on the storefront, a hint in the editor.
      if (!meta.product)
        return puck?.isEditing ? <ProductSectionHint text={copy.noProduct} /> : null
      const bar = (
        <StickyAtc
          product={meta.product}
          placement={placement === 'bar' ? 'bar' : 'corner'}
          addLabel={addLabel ?? copy.defaults.addLabel}
          soldOutLabel={soldOutLabel ?? copy.defaults.soldOutLabel}
          onAddToCart={meta.productActions?.addToCart}
          preview={puck?.isEditing === true}
        />
      )
      return look === 'glass' ? <div className={GLASS_BAR}>{bar}</div> : bar
    },
  } as ComponentConfig
}
