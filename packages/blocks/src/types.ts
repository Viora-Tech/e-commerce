import type { RichTextValue } from '@commerce/richtext'
import type { ReactNode } from 'react'
import type { EmiOffersContext } from './app-blocks/emi-offers-types'
import type { CartLineBreak, CartNudge } from './components/quantity-breaks/break-types'
/** Data shapes blocks render. Apps fetch these; blocks never touch the database. */

/**
 * `media.variants`/`media.thumbhash` straight off the row (see
 * `@commerce/core`'s media pipeline). Optional/nullable throughout: legacy
 * or still-`processing` media has neither, and `<Picture>` (./components/picture)
 * falls back to plain `url` in that case.
 */
export type MediaImage = {
  url: string
  alt: string | null
  contentType?: string | null | undefined
  variants?: Record<string, { avif: string; webp: string }> | null | undefined
  /** `variants` as widths alone, rebuilt from `url` (`../image-variants.ts`); set instead of the map. */
  variantWidths?: readonly number[] | undefined
  thumbhash?: string | null | undefined
  /** The original file's pixel width: `<Picture>` offers it when it beats the widest variant. */
  width?: number | null | undefined
  /** A video's smaller copy (worker-made); a video plays it when set, else `url`. */
  compactUrl?: string | null | undefined
}

export type CardProduct = {
  id: string
  handle: string
  title: string
  vendor: string | null
  productType: string | null
  /** The cheapest priced variant; null when no variant has a price yet ("Price coming soon"). */
  pricePaise: number | null
  mrpPaise: number | null
  available: number
  images: MediaImage[]
  /** The variant a card's Quick add puts in the cart: set only when the product has exactly one. */
  quickAddVariantId?: string | null | undefined
  /**
   * Each priced variant's one-unit price, set when the product has several: the card reads
   * "From" the lowest as the shopper's market shows it (a catalog's fixed price, else converted).
   */
  variantPrices?: readonly { id: string; pricePaise: number }[] | undefined
  /**
   * Out of stock but still selling as a pre-order (the product page's rule): the card shows a
   * "Pre-order" badge and its button reads `buttonLabel` instead of "Sold out". Null otherwise.
   */
  preorder?: { buttonLabel: string } | null | undefined
  /** Its pre-order switch is on, even while some units are in stock (`preorder` is then null). */
  preorderOn?: boolean | undefined
  /** Set while its launch date is still ahead: listed, not for sale yet. */
  comingSoon?: boolean | undefined
  /** Published reviews (Reviews app); absent or null when the product has none. */
  rating?: { average: number; count: number } | null | undefined
  /** When the product was added (ISO), for a card's "New" badge; absent in older data. */
  createdAt?: string | null | undefined
  /** The values of its colour option ("Black", "White"), for a card's swatches; absent: none. */
  swatches?: readonly string[] | null | undefined
}

/** One of the product's extra fields, ready to show: `text` to parse, `html` for a panel body. */
export type ProductFieldText = {
  text: string
  /** HTML for a panel body; on the storefront the server's sanitised copy (`productFieldsRichtext`). */
  html: ReactNode
}

export type ProductDetail = {
  id: string
  handle: string
  title: string
  /** Lexical JSON, or a plain string from the Shopify import. */
  description: RichTextValue | string | null
  vendor: string | null
  productType: string | null
  images: MediaImage[]
  /** Alternate product template (`product.<suffix>`), when one is assigned. */
  templateSuffix?: string | null | undefined
  options: { id: string; name: string; values: { id: string; value: string }[] }[]
  variants: {
    id: string
    title: string
    sku: string | null
    /** GTIN / EAN / UPC (the variant's barcode), for structured data; absent in older data. */
    barcode?: string | null | undefined
    /** Null: listed before the price is confirmed; shown as "Price coming soon", never purchasable. */
    pricePaise: number | null
    mrpPaise: number | null
    /**
     * Lowest price in the 30 days before the current price began (EU Omnibus prior price), set
     * only while the store's Preferences > Sale prices switch is on and the history knows one.
     */
    lowest30dPaise?: number | null | undefined
    available: number
    /** Can be added to cart right now: normal stock, or pre-order room beyond it. `available` alone undercounts a pre-order. */
    purchasable: boolean
    /**
     * Sells on pre-order once out of stock: the product has pre-order on and this variant allows
     * it. Absent (older data, the editor's samples) follows `product.preorder.enabled`.
     */
    preorder?: boolean | undefined
    /**
     * Units that can still be pre-ordered beyond `available` when the variant sells on pre-order
     * with a limit; null or absent when there is no limit. The quantity picker's cap is
     * `available + preorderRoom`.
     */
    preorderRoom?: number | null | undefined
    optionValueIds: string[]
    /** The variant's main image (first of `imageUrls`). */
    imageUrl: string | null
    /** The variant's own images in order; the gallery shows them first once it is picked. */
    imageUrls?: string[] | undefined
  }[]
  /** Store-timezone instant the product goes on sale; null = already on sale. */
  launchAt?: string | null | undefined
  /**
   * The shopper's market sells from a catalog that leaves this product out (Markets ›
   * Catalogs): the page shows it as not available in their country, never sold.
   */
  notSoldHere?: boolean | undefined
  preorder?:
    | {
        enabled: boolean
        buttonLabel: string
        /** ISO date; null when neither an absolute date nor "ships in N days" is set. */
        shipDate: string | null
        /**
         * The pre-order note under the button (#936), ship date already filled in; null or
         * absent when the product and the store have none.
         */
        note?: string | null | undefined
        /** "Pay ₹X now, ₹Y later" preview at the selected variant's price; null in `full` mode. */
        depositPreview: { payNowPaise: number; payLaterPaise: number } | null
        /**
         * Set when the store keeps the deposit if the balance is not paid within
         * this many days of being requested; the product page says so up front.
         */
        nonRefundableDepositDays?: number | null | undefined
        /** The pre-order campaign's badge (#144), shown beside the button; absent without one. */
        badgeText?: string | null | undefined
        /** The campaign's price per unit while on pre-order, after its discount; absent without one. */
        preorderPricePaise?: number | null | undefined
        /** The campaign's colours (hex, already checked); null keys keep the theme's. */
        colours?:
          | {
              buttonBackground: string | null
              buttonText: string | null
              badgeBackground: string | null
              badgeText: string | null
            }
          | null
          | undefined
      }
    | null
    | undefined
  /** The product's `custom` extra fields by key (spec cells, metafield accordions); none when absent. */
  fields?: Record<string, ProductFieldText> | undefined
  /** The collection the breadcrumb names between Home and the product. */
  collection?: { title: string; url: string } | null | undefined
}

export type ThemeMode = 'light' | 'dark' | 'system'

/** A menu link as the header and footer render it; children nest up to three levels. */
export type NavLink = {
  /** The menu item's id, which keys the rendered list (two items may share an href). */
  id: string
  label: string
  href: string
  children?: NavLink[] | undefined
}

/** A blog post as cards render it; `href` is the storefront path. */
export type CardArticle = {
  id: string
  href: string
  title: string
  excerpt: string
  author: string
  /** ISO timestamp. */
  publishedAt: string
  /** The date as the store shows it, already in its time zone. */
  dateLabel: string
  imageUrl: string | null
  imageVariants?: MediaImage['variants']
  imageAlt: string | null
  blogTitle: string
  tags?: string[] | undefined
}

/** `thumb`: a small copy for the tile; `url` opens from it. */
type ReviewCardPhoto = Record<'width' | 'height', number | null> & {
  url: string
  thumb?: string | undefined
}

/** One published review as the product page shows it (Reviews app). */
export type PublicReviewCard = {
  id: string
  rating: number
  title: string
  body: string
  /** First name and last initial. */
  name: string
  verified: boolean
  helpful: number
  /** The store's public reply. */
  reply: string | null
  /** "2 days ago", worked out on the server so the page hydrates with the same text. */
  whenLabel: string
  photos: ReviewCardPhoto[]
}

/**
 * What the product page hands the Product reviews section when the store installed the
 * Reviews app (`puck.metadata.appBlockContext.reviews`). Plain data: the widget posts to the
 * storefront's `/reviews/*` routes, which take the store from the hostname.
 */
export type ReviewsWidgetContext = {
  productId: string
  productTitle: string
  productImage: string | null
  storeName: string
  summary: { rating: number; count: number; stars: number[] }
  reviews: PublicReviewCard[]
  /**
   * `open`: the form can be sent. `signin`: only verified buyers may review and we do not
   * know who this is yet. `not_buyer`: signed in, but no order holds this product.
   */
  write: 'open' | 'signin' | 'not_buyer'
  signInUrl: string
  /** The order that makes this shopper a verified buyer, shown in the form. */
  verifiedOrder: number | null
  /** The signed link from a review request email, sent back with the review. */
  requestToken: string | null
  /** Name and email we already know (signed in or from the order); the form then skips email. */
  knownName: string
  emailKnown: boolean
  /** Open the form on arrival (from a review request email). */
  openForm: boolean
  onlyVerified: boolean
  /** The store shows customer photos (Reviews settings). */
  showPhotos: boolean
  /** The AI "What customers say" text, when the store has summaries on and one is written. */
  aiSummary?: string | null | undefined
  /** Answered product questions (Q&A), newest answer first. */
  questions?: PublicQuestion[] | undefined
}

/** One answered question as a product page shows it. */
export type PublicQuestion = {
  id: string
  question: string
  /** First name and last initial of who asked. */
  name: string
  answer: string
  /** "2 days ago": when the store answered. */
  whenLabel: string
}

/** One published review as the Reviews app's theme sections draw it (carousel, wall, photos). */
export type StoreReviewCard = {
  id: string
  rating: number
  title: string
  body: string
  /** First name and last initial. */
  name: string
  verified: boolean
  /** ISO date the review was written. */
  createdAt: string
  /** The product reviewed; null on a store review. */
  product: { title: string; handle: string } | null
  /** Photo URLs, empty when the store hides customer photos. */
  photos: string[]
  /** Their `srcset`s, in the same order. */
  photoSets?: (string | undefined)[] | undefined
}

/** What a Reviews section asks for. */
export type StoreReviewsQuery = {
  limit: number
  minRating?: number | undefined
  withPhotos?: boolean | undefined
  /** Only these products' reviews; empty is the whole store. */
  productHandles?: string[] | undefined
}

/** The published reviews a Reviews section draws, with the rating summary of the same products. */
export type StoreReviews = {
  summary: { rating: number; count: number; stars: number[] }
  reviews: StoreReviewCard[]
}

/**
 * How a Reviews section gets its reviews: the storefront reads the database, the theme editor
 * calls the API. Null when the store has not installed the Reviews app.
 */
export type ReviewsLoader = (query: StoreReviewsQuery) => Promise<StoreReviews | null>

/** A collection as the collection list section renders it. */
export type CardCollection = {
  handle: string
  title: string
  imageUrl: string | null
  imageVariants?: MediaImage['variants']
  productCount: number
}

/**
 * What the product page's sold-out "notify me" form (the Back in stock app's, injected by the
 * storefront) gets. `buttonText` is the app's "Button text" setting; null keeps the form's own.
 */
export type NotifyMeFormProps = {
  variantId: string
  whatsappEnabled: boolean
  buttonText?: string | null | undefined
  /** The campaign's button and pop-up (the app's `notifyWidgetOf`); null keeps the plain form. */
  widget?: NotifyMeWidget | null | undefined
  /** For the pop-up's "{product}": the product's and the picked variant's titles. */
  productTitle?: string | undefined
  variantTitle?: string | undefined
}

/** The Back in stock campaign's storefront button and pop-up, as the app hands them over. */
export type NotifyMeWidget = {
  buttonText: string
  buttonStyle: 'theme' | 'custom'
  buttonBackground: string
  buttonTextColor: string
  buttonRadius: 'none' | 'small' | 'medium' | 'large' | 'full'
  display: 'popup' | 'inline'
  popupHeading: string
  popupDescription: string
  emailPlaceholder: string
  emailError: string
  submitText: string
  disclaimer: string
  successHeading: string
  successMessage: string
  newsletter: boolean
  newsletterText: string
  newsletterPrechecked: boolean
}

/** One filter group as the Blocks theme's filters draw it, worked out by the storefront. */
export type BrowseFilterGroup = {
  id: string
  title: string
  /** The URL parameter its values are sent under. */
  param: string
  type: 'list' | 'boolean' | 'price_range'
  values: { value: string; label: string; count: number; checked: boolean }[]
  /** Price groups: the listing's top price and the picked range, in rupees. */
  price?: { max: number; min: number | null; to: number | null; minParam: string; maxParam: string }
  /** Open at first (something in it is picked, or it is availability). */
  open: boolean
}

/**
 * A collection or search listing as the Blocks theme's collection and search blocks read it
 * (`SectionMetadata.browseView`): the products of this page, the filters and sort, paging and
 * the collection's own words. Plain data the storefront builds from its existing loaders.
 */
export type BlocksBrowseView = {
  kind: 'collection' | 'search'
  /** Where the filters and sort submit (`/collections/x`, `/search`). */
  path: string
  title: string
  /** Lexical JSON or plain text; null without one. */
  description: unknown
  imageUrl: string | null
  imageVariants?: MediaImage['variants']
  /** The search words, on a search page. */
  q?: string | undefined
  /** "Showing results for …" when the words as typed found nothing. */
  corrected?: string | null | undefined
  products: CardProduct[]
  total: number
  page: number
  pages: number
  sort: string
  /** Null when the listing's default sort is in force. */
  sortParam: string | null
  sorts: { value: string; label: string }[]
  groups: BrowseFilterGroup[]
  /** Picked filters as chips, each with the link that drops it. */
  active: { label: string; href: string }[]
  /** The listing with no filters (Clear all). */
  clearHref: string
  /** A page of the listing, filters and sort kept: `{page}` stands for the number. */
  pageHref: string
}

/** One cart line as the Blocks theme's cart blocks draw it. */
export type BlocksCartLine = {
  id: string
  variantId: string
  productHandle: string
  productTitle: string
  /** Empty for a product with one variant ("Default"). */
  variantTitle: string
  imageUrl: string | null
  quantity: number
  unitPricePaise: number
  linePaise: number
  /** The most that can be ordered (stock). */
  available: number
  /** A pre-order line's badge and note; null otherwise. */
  preorder: { badge: string; note: string | null } | null
  /** The line's price went up since it was added (its sale ended). */
  priceChanged: boolean
  /** The quantity break its items reached (Quantity breaks app); unset without one. */
  tier?: CartLineBreak | null | undefined
  /** A Quantity breaks gift or add-on (phase 2): its chip, "Free" and the usual price struck. */
  dealExtra?: { dealId: string; kind: 'gift' | 'addon' } | null | undefined
  listPricePaise?: number | undefined
}

/**
 * The open blog post as the Blocks theme's blog post blocks read it
 * (`SectionMetadata.articleView`), worked out by the storefront's blog post page.
 */
export type BlocksArticleView = {
  title: string
  author: string | null
  /** The blog it is in, whose other posts "More posts" lists. */
  blogHandle: string
  /** The post's own path, and its full address for sharing. */
  path: string
  url: string
  /** ISO timestamp, and the date as the store shows it. */
  publishedAt: string
  dateLabel: string
  readingTime: string
  imageUrl: string | null
  imageVariants?: MediaImage['variants']
  imageAlt: string | null
  /** The post as stored (`parseRichText` reads it). */
  body: unknown
  /** The post's structured data for search engines, drawn with the section. */
  schema?: ReactNode
  /** The blog's name and address, for the way back to it. */
  blogTitle?: string | undefined
  blogPath?: string | undefined
  tags?: string[] | undefined
  /** The posts published just before and after it in the same blog. */
  previous?: ArticleLink | null | undefined
  next?: ArticleLink | null | undefined
}

export type ArticleLink = { href: string; title: string }

/** A content page (Content › Pages) as page blocks read it (`SectionMetadata.pageView`). */
export type BlocksPageView = {
  title: string
  /** The page as stored (`parseRichText` reads it). */
  body: unknown
}

/** A blog's list of posts as blog blocks read it (`SectionMetadata.blogView`). */
export type BlocksBlogView = {
  title: string
  /** The blog's own description; blank when it has none. */
  intro: string
  path: string
  /** This page of the posts, newest first. */
  posts: CardArticle[]
  /** Every tag used in the blog, and the one the list is narrowed to. */
  tags: string[]
  tag: string | null
  page: number
  pages: number
  /** The blog's structured data for search engines, drawn with its posts. */
  schema?: ReactNode
}

/**
 * The shopper's cart as the Blocks theme's cart page blocks read it (`SectionMetadata.cartView`),
 * worked out by the storefront from its own cart, discount and shipping loaders.
 */
export type BlocksCartView = {
  /** The theme editor's sample lines over an empty cart; unset for a real cart. */
  sample?: true | undefined
  lines: BlocksCartLine[]
  itemCount: number
  subtotalPaise: number
  /** The applied discount's label and amount; null without one. */
  discount: { label: string; paise: number } | null
  /** The next quantity break within reach (Quantity breaks app). */
  nudge?: CartNudge | null | undefined
  totalPaise: number
  /** Shipping before an address: free, or worked out at checkout. */
  shippingLabel: string
  /** Free shipping from this total (after discounts); null when the store has none here. */
  freeShippingPaise: number | null
  taxNote: string
  paymentLabels: string[]
  /** Back to the shop in the shopper's market. */
  shopHref: string
  /** A note under a line whose price went up, in the shopper's language. */
  priceChangedNote: string
  /** The total when paid by UPI and what that saves; null when the store has no such discount. */
  upi?: { totalPaise: number; savePaise: number } | null | undefined
  /** "or ₹X/month with EMI" for this total; null when the app does not offer it here. */
  emi?: EmiOffersContext | null | undefined
  /** Items "Buy again" could not add: the first few names and how many more. */
  skipped?: { titles: string[]; more: number } | undefined
}
