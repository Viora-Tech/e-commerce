/** SOURCE OF TRUTH: the Quantity breaks app's storefront embed and block — WHAT: the "Quantity breaks" app embed (the tier cards above Add to cart on every product with a live deal, with their look) and the app block of the same name for a merchant who places them elsewhere, and where the embed puts them (`breaksPlacement`) / WHY: the manifest (`app.ts`) and the admin editor's client-safe mirror (`commerce.blocks.config.ts`) attach the same arrays; no database import here, so the editor's browser bundle can import it (`@commerce/core/quantity-breaks-blocks`) */

import { QuantityBreakCards } from '@commerce/blocks/app-parts'
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import {
  BREAK_LOOK,
  type BreakActions,
  type BreakLook,
  type BreakProduct,
  breakLook,
  type QuantityBreakDeal,
} from '@commerce/blocks/quantity-breaks'
import type { AppBlockDefinition, AppEmbedDefinition } from '@commerce/plugins'
import type { Theme } from '../theme/schema'
import { QUANTITY_BREAKS_APP_ID } from './schemas'

/** The cards above Add to cart, on by default with the app. */
export const QUANTITY_BREAKS_EMBED = `${QUANTITY_BREAKS_APP_ID}/Offer`
/** The cards where the merchant places them. */
export const QUANTITY_BREAKS_BLOCK = `${QUANTITY_BREAKS_APP_ID}/TierCards`

/** What the product page route hands the block (`appBlockContext.quantityBreaks`). */
export type QuantityBreaksContext = {
  deal: QuantityBreakDeal
  product: BreakProduct
  /** An imported theme's colours; null on our themes. */
  theme: DrawerTheme | null
  actions: BreakActions
}

type BlockProps = Record<string, unknown> & {
  puck?: {
    isEditing?: boolean
    metadata?: {
      designMode?: boolean
      appBlockContext?: { quantityBreaks?: QuantityBreaksContext | null }
    }
  }
}

const showHide = [
  { label: 'Show', value: true },
  { label: 'Hide', value: false },
]

const fields = {
  heading: { type: 'text', label: 'Heading', metadata: { help: 'Leave empty for no heading.' } },
  savings: {
    type: 'radio',
    label: 'Saving shown as',
    options: [
      { label: 'Save 10%', value: 'percent' },
      { label: 'Save ₹500', value: 'amount' },
    ],
  },
  accentColour: {
    type: 'text',
    label: 'Selected card and badge',
    metadata: { colour: true, optional: true, help: 'Not set: your theme’s button colour.' },
  },
  savingColour: {
    type: 'text',
    label: 'Saving pill',
    metadata: { colour: true, optional: true, help: 'Not set: your theme’s success colour.' },
  },
  cardColour: {
    type: 'text',
    label: 'Card background',
    metadata: { colour: true, optional: true, help: 'Not set: your theme’s background.' },
  },
  corners: {
    type: 'select',
    label: 'Corners',
    options: [
      { label: 'Same as the theme', value: 'theme' },
      { label: 'Square', value: 'square' },
      { label: 'Small', value: 'small' },
      { label: 'Medium', value: 'medium' },
      { label: 'Large', value: 'large' },
    ],
  },
  showEach: { type: 'radio', label: 'Price of each item', options: showHide },
  showPicker: { type: 'radio', label: 'Size and colour for each item', options: showHide },
  showBadge: { type: 'radio', label: 'Badge ("Most popular")', options: showHide },
  hideStepper: {
    type: 'radio',
    label: 'Hide the theme’s quantity box',
    options: [
      { label: 'Hide', value: true },
      { label: 'Keep', value: false },
    ],
  },
}

/** A made-up product and deal, so the editor shows the block before a deal is live. */
const SAMPLE: Pick<QuantityBreaksContext, 'deal' | 'product'> = {
  deal: {
    id: 'sample',
    title: 'Buy more, save more',
    defaultQuantity: 2,
    tiers: [
      { quantity: 1, method: 'percent', value: 0, name: '', label: '', badge: '' },
      { quantity: 2, method: 'percent', value: 1_000, name: '', label: '', badge: 'Most popular' },
      { quantity: 3, method: 'percent', value: 1_500, name: '', label: '', badge: '' },
    ],
  },
  product: {
    id: 'sample',
    title: 'Your product',
    options: [],
    variants: [
      {
        id: 'sample',
        title: 'Default',
        pricePaise: 100_000,
        cap: null,
        purchasable: true,
        optionValueIds: [],
      },
    ],
  },
}

export const quantityBreaksEmbeds: AppEmbedDefinition[] = [
  {
    type: QUANTITY_BREAKS_EMBED,
    label: 'Quantity breaks',
    description:
      'The "Buy more, save more" cards above Add to cart, on every product with a live deal.',
    fields,
    defaultProps: BREAK_LOOK,
    enabledByDefault: true,
    // Only product pages (and pages with product cards) show the tier cards; home, content
    // pages and blogs show nothing of it.
    drawsOn: ['product', 'collection', 'search', 'cart'],
    // Drawn by the product page, above its buy buttons (`breaksPlacement`).
    render: () => null,
  },
]

export const quantityBreaksBlocks: AppBlockDefinition[] = [
  {
    type: QUANTITY_BREAKS_BLOCK,
    label: 'Quantity breaks',
    description:
      'The tier cards where you place them on a product page. The app already shows them above Add to cart; with this block they show here instead.',
    icon: 'BadgePercent',
    fields,
    defaultProps: BREAK_LOOK,
    render: (props: BlockProps) => {
      const ctx = props.puck?.metadata?.appBlockContext?.quantityBreaks
      const editing = props.puck?.isEditing || props.puck?.metadata?.designMode
      if (!ctx && !editing) return null
      const { deal, product } = ctx ?? SAMPLE
      return (
        <div className="mx-auto w-full max-w-md px-4 py-3">
          <QuantityBreakCards
            deal={deal}
            product={product}
            look={breakLook(props)}
            theme={ctx?.theme ?? null}
            actions={ctx?.actions}
          />
        </div>
      )
    },
  },
]

/** The look of the cards above Add to cart in this theme; null where the embed is switched off. */
export function breaksPlacement(theme: Pick<Theme, 'appEmbeds'>): BreakLook | null {
  const state = theme.appEmbeds[QUANTITY_BREAKS_EMBED]
  return state && !state.enabled ? null : breakLook(state?.settings)
}
