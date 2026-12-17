import type { DeliveryCheckerContext } from '../app-blocks/delivery-checker-block'
import BlocksPdpBuy from '../components/blocks-theme/blocks-pdp-buy'
import BlocksPdpDelivery from '../components/blocks-theme/blocks-pdp-delivery'
import BlocksPdpDescription from '../components/blocks-theme/blocks-pdp-description'
import BlocksPdpGallery, {
  type GalleryLayout,
  type GalleryRatio,
} from '../components/blocks-theme/blocks-pdp-gallery'
import BlocksPdpPrice from '../components/blocks-theme/blocks-pdp-price'
import BlocksPdpRating from '../components/blocks-theme/blocks-pdp-rating'
import BlocksPdpShare from '../components/blocks-theme/blocks-pdp-share'
import BlocksPdpStock from '../components/blocks-theme/blocks-pdp-stock'
import BlocksPdpTitle from '../components/blocks-theme/blocks-pdp-title'
import BlocksPdpVariants, {
  type VariantPickerStyle,
} from '../components/blocks-theme/blocks-pdp-variants'
import BlocksProductProvider from '../components/blocks-theme/blocks-product-provider'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksThemeContent } from '../data/blocks-theme'
import { blocksProductContent as pc } from '../data/blocks-theme-product'
import { withImageVariants } from '../image-variants'
import {
  block,
  C,
  designId,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  type PuckProp,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  yesNo,
} from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'
import type { SectionMetadata } from './dynamic'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme product page, Product information, buy box blocks
 * WHAT:  The Blocks theme's product page section ("Product information") as groups and blocks,
 *        Shopify Horizon's way: Product gallery, Product title, Product price, Product rating,
 *        Variant picker, Stock note, Buy buttons (quantity, Add to cart, Buy it now), Delivery
 *        estimate, Description, Collapsible rows (the kit's Accordion) and Share. The section
 *        holds the page's product (`metadata.product`) and the picked variant for every block in
 *        it; Add to cart and Buy it now call the storefront's own actions
 *        (`metadata.productActions`), never new checkout code.
 * WHERE: `./blocks-theme.tsx` merges these in; add it to the product template.
 */

const meta = (puck: PuckProp | undefined) => (puck?.metadata ?? {}) as SectionMetadata

/** The product's real rating as the product page hands it (`appBlockContext.rating`). */
const ratingOf = (m: SectionMetadata): { rating: number; count: number } | null => {
  const r = m.appBlockContext?.rating as { rating?: unknown; count?: unknown } | null | undefined
  return r && typeof r.rating === 'number' && typeof r.count === 'number'
    ? { rating: r.rating, count: r.count }
    : null
}

function productLeaves(): Configs {
  return {
    BlocksProductGallery: block(
      'BlocksProductGallery',
      {
        fields: {
          layout: L(
            segments(pc.fields.layout, [
              ['thumbnails', pc.fields.thumbnails],
              ['stacked', pc.fields.stacked],
            ]),
          ),
          ratio: L(
            segments(pc.fields.ratio, [
              ['square', pc.fields.square],
              ['portrait', pc.fields.portrait],
              ['natural', pc.fields.natural],
              ['wide', pc.fields.wide],
            ]),
          ),
          zoom: C(yesNo(pc.fields.zoom)),
          // Added later with no defaults: a gallery saved before them draws as it did.
          lit: L({ ...yesNo(pc.fields.lit), unset: false }),
          lens: C({
            ...yesNo(pc.fields.lens),
            unset: false,
            visibleIf: { field: 'lit', is: true },
          }),
          framed: L(yesNo(pc.fields.framed)),
          ...leafLayout(false),
        },
      },
      {
        layout: 'thumbnails',
        ratio: 'square',
        zoom: true,
        framed: false,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, layout, ratio, zoom, framed, lit, lens }) => (
        <BlocksPdpGallery
          layout={layout as GalleryLayout}
          ratio={ratio as GalleryRatio}
          zoom={zoom !== false}
          framed={framed === true}
          lit={lit === true}
          lens={lens === true}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksProductTitle: block(
      'BlocksProductTitle',
      {
        fields: {
          showVendor: C(yesNo(pc.fields.showVendor)),
          size: L(
            segments(pc.fields.size, [
              ['small', pc.fields.small],
              ['medium', pc.fields.medium],
              ['large', pc.fields.large],
              ['heading', pc.fields.sectionHeading],
              ['tight', pc.fields.tightHeading],
              ['buyBox', pc.fields.buyBox],
            ]),
          ),
          level: C(
            segments(pc.fields.level, [
              ['h1', pc.fields.pageTitle],
              ['h2', pc.fields.sectionTitle],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { showVendor: false, size: 'medium', level: 'h1', ...leafDefaults(false) },
      ({ puck, id, showVendor, size: s, level }) => (
        <BlocksPdpTitle
          blockId={designId(puck, id)}
          showVendor={showVendor === true}
          level={level === 'h2' ? 'h2' : 'h1'}
          size={s as 'medium'}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksProductPrice: block(
      'BlocksProductPrice',
      {
        fields: {
          showCompare: C(yesNo(pc.fields.showCompare)),
          showSaving: C(yesNo(pc.fields.showSaving)),
          showTaxNote: C(yesNo(pc.fields.showTaxNote)),
          plain: L(yesNo(pc.fields.plainPrice)),
          size: L(
            segments(pc.fields.size, [
              ['small', pc.fields.small],
              ['medium', pc.fields.medium],
              ['large', pc.fields.large],
              ['buyBox', pc.fields.buyBox],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        showCompare: true,
        showSaving: true,
        showTaxNote: true,
        plain: false,
        size: 'medium',
        ...leafDefaults(false),
      },
      ({ puck, id, showCompare, showSaving, showTaxNote, plain, size: s }) => (
        <BlocksPdpPrice
          blockId={designId(puck, id)}
          showCompare={showCompare !== false}
          showSaving={showSaving !== false}
          showTaxNote={showTaxNote !== false}
          plain={plain === true}
          size={s as 'medium'}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksProductRating: block(
      'BlocksProductRating',
      {
        fields: {
          showCount: C(yesNo(pc.fields.showCount)),
          // Added later with no default: without it a product with no reviews shows no stars.
          invite: C({ ...yesNo(pc.fields.invite), unset: false }),
          ...leafLayout(false),
        },
      },
      { showCount: true, ...leafDefaults(false) },
      ({ puck, showCount, invite }) => (
        <BlocksPdpRating
          showCount={showCount !== false}
          invite={invite === true}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksVariantPicker: block(
      'BlocksVariantPicker',
      {
        fields: {
          look: C(
            segments(pc.fields.style, [
              ['buttons', pc.fields.buttons],
              ['dropdown', pc.fields.dropdown],
              ['swatches', pc.fields.swatches],
              ['soft', pc.fields.softPills],
            ]),
          ),
          fine: L(yesNo(pc.fields.fine)),
          ...leafLayout(false),
        },
      },
      { look: 'buttons', fine: false, ...leafDefaults(false), width: 'fill' },
      ({ puck, look, fine }) => (
        <BlocksPdpVariants
          look={look as VariantPickerStyle}
          fine={fine === true}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksStockNote: block(
      'BlocksStockNote',
      {
        fields: {
          threshold: C({ type: 'number', label: pc.fields.threshold, min: 1, max: 50 }),
          ...leafLayout(false),
        },
      },
      { threshold: 5, ...leafDefaults(false) },
      ({ puck, threshold }) => (
        <BlocksPdpStock threshold={threshold as number} editing={isEditing(puck)} />
      ),
    ),
    BlocksBuyButtons: block(
      'BlocksBuyButtons',
      {
        fields: {
          showQuantity: C(yesNo(pc.fields.showQuantity)),
          showBuyNow: C(yesNo(pc.fields.showBuyNow)),
          addStyle: C(
            segments(pc.fields.addStyle, [
              ['default', pc.fields.filled],
              ['outline', pc.fields.outline],
              ['dark', pc.fields.dark],
              ['raised', blocksThemeContent.fields.raised],
            ]),
          ),
          // Added later with no defaults: buttons saved before them say only what they did.
          full: C({ ...yesNo(pc.fields.fullButtons), unset: false }),
          stockAbove: C({
            ...yesNo(pc.fields.stockAbove),
            unset: false,
            visibleIf: { field: 'full', is: true },
          }),
          showNotify: C(yesNo(pc.fields.showNotify)),
          notifyHeading: C({ type: 'text', label: pc.fields.notifyHeading }),
          notifyText: C({ type: 'text', label: pc.fields.notifyText }),
          ...leafLayout(false),
        },
      },
      {
        showQuantity: true,
        showBuyNow: true,
        addStyle: 'outline',
        showNotify: false,
        notifyHeading: pc.defaults.notifyHeading,
        notifyText: pc.defaults.notifyText,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({
        puck,
        showQuantity,
        showBuyNow,
        addStyle,
        showNotify,
        notifyHeading,
        notifyText,
        full,
        stockAbove,
      }) => (
        <BlocksPdpBuy
          full={full === true}
          stockAbove={stockAbove === true}
          showQuantity={showQuantity !== false}
          showBuyNow={showBuyNow !== false}
          addStyle={
            addStyle === 'default' || addStyle === 'dark' || addStyle === 'raised'
              ? addStyle
              : 'outline'
          }
          showNotify={showNotify === true}
          notifyHeading={notifyHeading as string}
          notifyText={notifyText as string}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksDeliveryEstimate: block(
      'BlocksDeliveryEstimate',
      { fields: { heading: C({ type: 'text', label: pc.fields.heading }), ...leafLayout(false) } },
      { heading: pc.defaults.deliveryHeading, ...leafDefaults(false), width: 'fill' },
      ({ puck, heading }) => (
        <BlocksPdpDelivery
          heading={heading as string}
          context={
            meta(puck).appBlockContext?.deliveryChecker as DeliveryCheckerContext | undefined
          }
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksProductDescription: block(
      'BlocksProductDescription',
      { fields: { clamp: C(yesNo(pc.fields.clamp)), ...leafLayout(false) } },
      { clamp: false, ...leafDefaults(false) },
      ({ puck, clamp }) => (
        <BlocksPdpDescription clamp={clamp === true} editing={isEditing(puck)} />
      ),
    ),
    BlocksProductShare: block(
      'BlocksProductShare',
      {
        fields: {
          label: C({ type: 'text', label: pc.fields.label }),
          plain: L(yesNo(pc.fields.plainIcons)),
          ...leafLayout(false),
        },
      },
      { label: pc.defaults.shareLabel, plain: false, ...leafDefaults(false) },
      ({ puck, id, label, plain }) => (
        <BlocksPdpShare
          blockId={designId(puck, id)}
          label={label as string}
          plain={plain === true}
          editing={isEditing(puck)}
        />
      ),
    ),
  }
}

/** The product blocks and the Product information section built over them (and `leaves`). */
export function blocksProductSections(leaves: Configs): Configs {
  const own = productLeaves()
  const node = nodeOf({ ...leaves, ...own })
  return {
    ...own,
    BlocksMainProduct: block(
      'BlocksMainProduct',
      { ...sectionGroupShape({ animation: false }), padding: false },
      {
        ...SECTION_GROUP_DEFAULTS,
        direction: 'row',
        align: 'start',
        gap: 48,
        paddingTop: 32,
        paddingBottom: 64,
        content: [
          // Pictures on the left half, the buy box on the right; stacked on a phone.
          node('BlocksGroup', {
            _name: 'Media',
            width: 'fill',
            mobileWidth: 'fill',
            content: [node('BlocksProductGallery')],
          }),
          node('BlocksGroup', {
            _name: 'Details',
            width: 'fill',
            mobileWidth: 'fill',
            gap: 20,
            content: [
              node('BlocksProductTitle'),
              node('BlocksProductRating'),
              node('BlocksProductPrice'),
              node('BlocksVariantPicker'),
              node('BlocksStockNote'),
              node('BlocksBuyButtons'),
              node('BlocksDeliveryEstimate'),
              node('BlocksProductDescription'),
              {
                type: 'KitAccordion',
                props: {
                  ...(leaves.KitAccordion?.defaultProps as Record<string, unknown>),
                  content: pc.defaults.rows.map((row) => ({
                    type: 'KitAccordionItem',
                    props: {
                      ...(leaves.KitAccordionItem?.defaultProps as Record<string, unknown>),
                      title: row.title,
                      open: false,
                      content: [node('BlocksText', { body: row.text })],
                    },
                  })),
                },
              },
              node('BlocksProductShare'),
            ],
          }),
        ],
      },
      ({ puck, ...p }) => {
        const m = meta(puck)
        const editing = isEditing(puck)
        if (!m.product && !editing) return null
        const page = m.productPage
        const section = (
          <BlocksProductProvider
            product={m.product ? withImageVariants({ ...m.product, fields: undefined }) : null}
            addToCart={m.productActions?.addToCart}
            buyNow={m.productActions?.buyNow}
            editing={editing}
            rating={ratingOf(m)}
            notify={page?.notify}
            selling={
              page && {
                upiDiscount: page.upiDiscount,
                UnderPrice: page.UnderPrice,
                aboveBuy: page.aboveBuy,
                belowBuy: page.belowBuy,
              }
            }
          >
            <BlocksSectionFrame
              {...(p as unknown as BlocksSectionFrameProps)}
              as="section"
              slot="blocks-main-product"
            />
          </BlocksProductProvider>
        )
        return page?.wrap ? page.wrap(section) : section
      },
      {},
      true,
    ),
  }
}
