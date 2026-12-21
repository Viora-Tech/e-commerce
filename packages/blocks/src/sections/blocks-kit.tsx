import { KitCountdown } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import type { ArticleLoader } from '../blog-posts-block'
import type { KitCountdownProps } from '../components/blocks-kit/kit-countdown'
import KitVideo, { type KitVideoProps } from '../components/blocks-kit/kit-video'
import type { AccessoriesLoader } from '../components/blocks-kit/product-page/kit-add-ons'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { ProductLoader } from '../puck-config'
import type { ReviewsLoader } from '../types'
import { blocksKitAccordion } from './blocks-kit-accordion'
import { blocksKitBrand } from './blocks-kit-brand'
import { blocksKitCarousel } from './blocks-kit-carousel'
import { blocksKitChrome, type MarketsLoader } from './blocks-kit-chrome'
import { blocksKitColumns } from './blocks-kit-columns'
import {
  type BlocksKitChild,
  type BlocksKitPageSection,
  type BlocksKitSection,
  C,
  hours,
  image,
  kf,
  kitBlock,
  L,
  segments,
  text,
  yesNo,
} from './blocks-kit-fields'
import { blocksKitFrames } from './blocks-kit-frames'
import { blocksKitMarquee } from './blocks-kit-marquee'
import { blocksKitMosaic } from './blocks-kit-mosaic'
import { blocksKitOrbit } from './blocks-kit-orbit'
import { blocksKitPanels } from './blocks-kit-panels'
import { blocksKitPosts } from './blocks-kit-posts'
import { blocksKitProduct, type ProductDetailLoader } from './blocks-kit-product'
import { blocksKitSection } from './blocks-kit-section'
import { blocksKitSocial } from './blocks-kit-social'
import { blocksKitSocialPost } from './blocks-kit-social-post'
import { blocksKitStore, type ProductCountLoader } from './blocks-kit-store'
import { blocksKitTabs } from './blocks-kit-tabs'
import { blocksKitUnbox } from './blocks-kit-unbox'
import { videoField } from './framed'
import { kitAddedOverlays } from './kit-added/overlays'
import { kitAddedPages } from './kit-added/pages'
import { kitAddedProduct } from './kit-added/product'
import { kitAddedTools } from './kit-added/tools'
import type { CollectionLoader, SingleProductLoader } from './library'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks kit, KitVideo, KitCountdown, shared blocks for converted themes
 * WHAT:  Blocks that sit in any Blocks theme group beside Heading, Text and Button: video,
 *        countdown (and, as the conversion goes on, carousel, marquee, tabs, accordion, product
 *        loop, reviews, stats, forms and popups). Each reads only the Blocks tokens, so a theme's
 *        tokens (Waimers' among them) restyle them with everything else.
 * WHY:   The Waimers theme is being rebuilt from groups and blocks (docs/handoff/changes/
 *        2026-12-13-waimers-native-conversion.md); these are the pieces the Blocks theme itself
 *        does not have yet, generic so any store can use them.
 * WHERE: `../puck-config.tsx` registers them; groups allow them through `BLOCKS_IN_GROUPS`; the
 *        `blocks` theme pack offers them (`../section-categories.ts`).
 */

export {
  BLOCKS_KIT_CHILDREN,
  BLOCKS_KIT_PAGE_SECTIONS,
  BLOCKS_KIT_SECTIONS,
  type BlocksKitChild,
  type BlocksKitPageSection,
  type BlocksKitSection,
} from './blocks-kit-fields'

type KitType = BlocksKitSection | BlocksKitChild | BlocksKitPageSection
export type BlocksKitProps = Record<KitType, Record<string, unknown>>

/** What the kit reads from the store (the storefront and the editor pass their own). */
export type BlocksKitOptions = {
  loadReviews?: ReviewsLoader | undefined
  /** Products of a collection, for the Stock count. */
  loadProducts?: ProductLoader | undefined
  /** A collection's products in stock or in all, counted by the store (better than the two). */
  loadProductCount?: ProductCountLoader | undefined
  /** One product with its variants and pictures, for a Product block. */
  loadProductDetail?: ProductDetailLoader | undefined
  /** What to tick along with a product, for Accessories. */
  loadAccessories?: AccessoriesLoader | undefined
  /** One product as a card, by handle, for an Orbit product chosen by hand. */
  loadProduct?: SingleProductLoader | undefined
  /** Collections by handle, for a Product count of every product. */
  loadCollections?: CollectionLoader | undefined
  /** Blog posts, for Posts. */
  loadArticles?: ArticleLoader | undefined
  /** The store's countries, for the Country picker. */
  loadMarkets?: MarketsLoader | undefined
}

export function blocksKitSections(
  options: BlocksKitOptions = {},
): Record<KitType, ComponentConfig> {
  return {
    ...blocksKitCarousel(),
    ...blocksKitMarquee(),
    ...blocksKitColumns(),
    ...blocksKitTabs(),
    ...blocksKitAccordion(),
    ...blocksKitPanels(),
    ...blocksKitMosaic(options),
    ...blocksKitOrbit(options),
    ...blocksKitBrand(options),
    ...blocksKitUnbox(),
    ...blocksKitSocialPost(),
    ...blocksKitPosts(options.loadArticles),
    ...blocksKitSocial(options.loadReviews),
    ...blocksKitStore(options),
    ...blocksKitProduct(options.loadProductDetail),
    ...blocksKitChrome(options.loadMarkets),
    ...blocksKitFrames(),
    ...blocksKitSection(),
    ...kitAddedProduct(options),
    ...kitAddedOverlays(options),
    ...kitAddedPages(options),
    ...kitAddedTools(options),
    KitVideo: kitBlock(
      'KitVideo',
      {
        src: C(videoField(kf.videoUrl, 'embed')),
        mobileSrc: C(videoField(kf.mobileVideoUrl, 'file')),
        autoplay: C(yesNo(kf.autoplay)),
        loop: C({
          ...yesNo(kf.loop),
          unset: true,
          visibleIf: { field: 'autoplay', is: true },
        }),
        poster: C({ ...image(kf.poster), tile: true }),
        fit: L(
          segments(kf.fit, [
            ['cover', kf.cover],
            ['contain', kf.contain],
          ]),
        ),
        ratio: L(
          segments(kf.ratio, [
            ['16/9', '16:9'],
            ['4/5', '4:5'],
            ['1/1', '1:1'],
            ['natural', kf.natural],
            ['fill', kf.fill],
          ]),
        ),
        controls: C(yesNo(kf.controls)),
        priority: C(yesNo(kf.priority)),
      },
      {
        src: '',
        mobileSrc: '',
        poster: { url: '', alt: '' },
        fit: 'cover',
        ratio: '16/9',
        autoplay: true,
        loop: true,
        controls: false,
        priority: false,
      },
      (p) => <KitVideo {...(p as unknown as KitVideoProps)} />,
    ),

    KitCountdown: kitBlock(
      'KitCountdown',
      {
        mode: C(
          segments(kf.mode, [
            ['daily', kf.daily],
            ['deadline', kf.deadline],
          ]),
        ),
        deadline: C({ ...text(kf.deadlineAt), visibleIf: { field: 'mode', is: 'deadline' } }),
        cutoffHour: C({ ...hours(kf.cutoffHour), visibleIf: { field: 'mode', is: 'daily' } }),
        before: C(text(kf.before)),
        after: C(text(kf.after)),
        look: L(
          segments(kf.look, [
            ['text', kf.text],
            ['boxes', kf.boxes],
            ['tiles', kf.tiles],
            ['strip', kf.strip],
          ]),
        ),
      },
      {
        mode: 'daily',
        deadline: '',
        cutoffHour: 12,
        before: copy.countdown.before,
        after: copy.countdown.after,
        look: 'text',
      },
      (p) => <KitCountdown {...(p as unknown as KitCountdownProps)} />,
    ),
  } satisfies Record<KitType, ComponentConfig>
}
