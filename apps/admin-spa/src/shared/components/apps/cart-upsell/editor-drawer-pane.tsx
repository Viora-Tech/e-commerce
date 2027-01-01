'use client'

import {
  CartDrawerView,
  type DrawerActions,
  type DrawerTheme,
  type DrawerUpsell,
} from '@commerce/blocks/cart-upsell'
import { type CartDrawerConfig, previewDrawerData } from '@commerce/core/cart-upsell'
import { sampleLines } from './editor-state'

type EditorDrawerPaneProps = {
  config: CartDrawerConfig
  theme: DrawerTheme | null
  /** Store products: the first fill the sample cart, the rest are upsell candidates. */
  products: DrawerUpsell[]
  /** The merchant's picked upsells, when they picked some. */
  picked: DrawerUpsell[]
  /** The top bar's "Show items in cart": with items, or the empty cart. */
  filled: boolean
}

/** Nothing in the preview does anything: it is a picture of the drawer. */
const NO_ACTIONS: DrawerActions = {
  onClose: () => undefined,
  onQuantity: () => undefined,
  onSwapVariant: () => undefined,
  onAdd: () => undefined,
  onApplyCode: async () => null,
  onRemoveCode: () => undefined,
}

/**
 * Upcart's editor preview: the storefront's own drawer at full height against the right edge,
 * no frame or page sketch, at the drawer's width, in the store theme's colours, priced by the
 * real discount evaluator from the draft.
 */
export default function EditorDrawerPane({
  config,
  theme,
  products,
  picked,
  filled,
}: EditorDrawerPaneProps) {
  // Render logic
  const lines = filled ? sampleLines(products) : []
  const candidates = config.upsells.mode === 'manual' ? picked : products.slice(lines.length)
  const data = previewDrawerData(config, lines, candidates)
  return (
    <div
      className="h-full w-full overflow-hidden border-line lg:border-l"
      style={{ background: theme?.background ?? '#ffffff' }}
    >
      <CartDrawerView
        look={config}
        theme={theme}
        data={data}
        pending={false}
        actions={NO_ACTIONS}
        preview
      />
    </div>
  )
}
