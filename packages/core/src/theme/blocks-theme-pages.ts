/**
 * SOURCE OF TRUTH: the Blocks theme's resource templates (product, collection, cart, search) when
 * the theme has no stored row for them. WHAT each is one Blocks main section as a tree of groups
 * and blocks with fixed ids, so Layers shows the tree and a click on the canvas finds its block.
 * Only the settings that differ from each block's defaults are written; the editor and the
 * storefront fill the rest from the blocks' Puck defaults. WHY a Blocks theme should open its
 * product page as blocks, not the older fixed "Product information". Pure: no database.
 */
import type { StoredBlock } from './nested-blocks'
import type { TemplateData, TemplateKey } from './templates-data'

const node = (
  type: string,
  id: string,
  props: Record<string, unknown> = {},
  content?: StoredBlock[],
): StoredBlock => ({ type, props: { ...props, id, ...(content ? { content } : {}) } })

const text = (id: string, body: string) => node('BlocksText', id, { body })

/** Product information: the gallery half and the details half (`blocks-theme-product.tsx`). */
function mainProduct(): StoredBlock {
  const p = 'blocks-product'
  const row = (key: string, title: string, body: string) =>
    node('KitAccordionItem', `${p}-row-${key}`, { title, open: false }, [
      text(`${p}-row-${key}-text`, body),
    ])
  return node(
    'BlocksMainProduct',
    `${p}-main`,
    { direction: 'row', align: 'start', gap: 48, paddingTop: 32, paddingBottom: 64 },
    [
      node('BlocksGroup', `${p}-media`, { _name: 'Media', width: 'fill', mobileWidth: 'fill' }, [
        node('BlocksProductGallery', `${p}-gallery`, { width: 'fill' }),
      ]),
      node(
        'BlocksGroup',
        `${p}-details`,
        { _name: 'Details', width: 'fill', mobileWidth: 'fill', gap: 20 },
        [
          node('BlocksProductTitle', `${p}-title`),
          node('BlocksProductRating', `${p}-rating`),
          node('BlocksProductPrice', `${p}-price`),
          node('BlocksVariantPicker', `${p}-variants`, { width: 'fill' }),
          node('BlocksStockNote', `${p}-stock`),
          node('BlocksBuyButtons', `${p}-buy`, { width: 'fill' }),
          node('BlocksDeliveryEstimate', `${p}-delivery`, { width: 'fill' }),
          node('BlocksProductDescription', `${p}-description`),
          node('KitAccordion', `${p}-rows`, {}, [
            row(
              'shipping',
              'Shipping',
              '<p>Orders leave within a day and reach most of India in 2 to 5 days. Free shipping on prepaid orders.</p>',
            ),
            row(
              'returns',
              'Returns',
              '<p>Changed your mind? Return unused items within 7 days of delivery for a full refund.</p>',
            ),
            row(
              'care',
              'Care',
              '<p>Wipe with a soft dry cloth. Keep away from water and direct heat.</p>',
            ),
          ]),
          node('BlocksProductShare', `${p}-share`),
        ],
      ),
    ],
  )
}

/** Each resource template's Blocks main section; more join as they are built. */
const MAIN: Partial<Record<TemplateKey, () => StoredBlock>> = {
  product: mainProduct,
}

/** The templates a Blocks theme draws as Blocks sections when it has no row for them. */
export const BLOCKS_PAGE_TEMPLATES = Object.keys(MAIN) as TemplateKey[]

/** A Blocks theme's template for `key` with no stored row; null when it has no Blocks version. */
export function blocksPageTemplate(key: TemplateKey): TemplateData | null {
  const main = MAIN[key]
  if (!main) return null
  return {
    root: { props: {} },
    content: [main() as TemplateData['content'][number]],
    zones: {},
  }
}
