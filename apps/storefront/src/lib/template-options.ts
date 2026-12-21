import type { SectionMetadata } from '@commerce/blocks/puck'
import type { ReactNode } from 'react'

/** What a route hands `renderTemplate` (`lib/template-render.tsx`) beside the template's key. */
export type TemplateOptions = {
  /** The resource's assigned alternate (`product.template_suffix`); blank for the default. */
  suffix?: string | null | undefined
  /** `?view=` from the Customize preview, which wins over `suffix` while previewing. */
  view?: string | undefined
  /** Renderers for the dynamic sections this route can fill (its main section, header, ...). */
  renderers?: SectionMetadata['renderers']
  /** Data and bound actions app blocks need beyond their own settings (a product, a subscribe action). */
  appBlockContext?: SectionMetadata['appBlockContext']
  /** The product being viewed, for the product page sections (tabs, specs, size guide...). */
  product?: SectionMetadata['product']
  /** Actions bound to `product` (the sticky add-to-cart bar's add to cart). */
  productActions?: SectionMetadata['productActions']
  /** The product page's payment, offers and fields, for the Blocks theme's product blocks. */
  productPage?: SectionMetadata['productPage']
  /** A collection or search listing, for the Blocks theme's collection and search blocks. */
  browseView?: SectionMetadata['browseView']
  /** The open blog post, for the Blocks theme's blog post blocks. */
  articleView?: SectionMetadata['articleView']
  /** The open content page, and the open blog, for the kit's page and blog blocks. */
  pageView?: SectionMetadata['pageView']
  blogView?: SectionMetadata['blogView']
  /**
   * The cart for the Blocks theme's cart page blocks, loaded only when the template draws the
   * Blocks Cart page (the older cart section loads its own). `discountField` is the route's own
   * code field for that cart.
   */
  loadCartView?:
    | (() => Promise<{
        view: NonNullable<SectionMetadata['cartView']>
        discountField?: ReactNode
      }>)
    | undefined
  cartActions?: SectionMetadata['cartActions']
  /** The page's own product or collection, for settings connected to its dynamic sources. */
  sources?: { productId?: string | undefined; collectionId?: string | undefined }
  /** Told which section types this request draws (hidden ones left out), before they render. */
  onSections?: ((types: ReadonlySet<string>) => void) | undefined
  /** Imported sections' markup rides in the RSC payload, for a render the browser draws (`LiquidHtml`). */
  inlineLiquid?: boolean | undefined
}
