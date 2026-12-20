/**
 * The pages `bun run check:page-size` measures, as the section and block types each one draws
 * (header and footer too). The `new store` ones are the default templates a shop starts with; the
 * `full` ones are the types on the biggest home and product pages merchants have built so far.
 */

const CHROME = ['AnnouncementBar', 'Header', 'Newsletter', 'Footer', 'CookieBanner']

const FULL_CHROME = [
  ...['BlocksHeader', 'BlocksLogo', 'BlocksMenu', 'BlocksMobileMenu', 'BlocksSearchIcon'],
  ...['BlocksCartIcon', 'KitMenuRow', 'KitDropdown', 'KitMarketPicker', 'KitMarquee'],
  ...['BlocksFooter', 'BlocksCopyright', 'BlocksDivider', 'BlocksEmailSignup', 'BlocksGrid'],
  ...['BlocksGroup', 'BlocksHeading', 'BlocksIcon', 'BlocksPaymentIcons', 'BlocksSocialIcons'],
  ...['BlocksText', 'KitSection', 'CookieBanner', 'MobileDock', 'SignupPopup'],
]

const CARD = [
  ...['BlocksProductGrid', 'BlocksProductCard', 'BlocksCardBadge', 'BlocksCardImage'],
  ...['BlocksCardPrice', 'BlocksCardQuickAdd', 'BlocksCardRating', 'BlocksCardTitle'],
  'BlocksCardWishlist',
]

export const PAGES = [
  {
    name: 'home (new store)',
    route: 'template:home',
    types: [...CHROME, 'Hero', 'ProductGrid', 'RichText'],
  },
  {
    name: 'collection (new store)',
    route: 'template:collection',
    types: [...CHROME, 'MainCollection'],
  },
  {
    name: 'product (new store)',
    route: 'template:product',
    types: [...CHROME, 'MainProduct', 'RecentlyViewed'],
  },
  { name: 'cart (new store)', route: 'template:cart', types: [...CHROME, 'MainCart'] },
  { name: 'sign in (new store)', route: 'template:login', types: [...CHROME, 'MainLogin'] },
  { name: 'checkout', route: 'page:checkout', types: [...FULL_CHROME, ...CARD] },
  {
    name: 'home (full)',
    route: 'template:home',
    types: [
      ...FULL_CHROME,
      ...CARD,
      ...['BlocksBadge', 'BlocksButton', 'BlocksBuyButtons', 'BlocksImage', 'BlocksSlide'],
      ...['BlocksProductGallery', 'BlocksProductPrice', 'BlocksProductShare', 'BlocksProductTitle'],
      ...['BlocksVariantPicker', 'KitBrandTile', 'KitCarousel', 'KitCountdown', 'KitHeadline'],
      ...['KitMosaic', 'KitOrbit', 'KitOrbitItem', 'KitPanel', 'KitPanels', 'KitPostCard'],
      ...['KitPostText', 'KitPosts', 'KitProduct', 'KitProductLink', 'KitProductPicture'],
      ...['KitRating', 'KitReviewCards', 'KitReviewPhotos', 'KitReviewWrite', 'KitReviewers'],
      ...['KitSlideNumber', 'KitSocialPost', 'KitStockCount', 'KitTab', 'KitTabs'],
      ...['KitTabsHeading', 'KitTile', 'KitUnbox', 'KitUnboxBox'],
    ],
  },
  {
    name: 'product (full)',
    route: 'template:product',
    types: [
      ...FULL_CHROME,
      ...CARD,
      ...['BlocksMainProduct', 'BlocksBuyButtons', 'BlocksProductGallery', 'BlocksProductPrice'],
      ...['BlocksProductRating', 'BlocksProductTitle', 'BlocksVariantPicker', 'KitAddOns'],
      ...['KitColumns', 'KitProductEmi', 'KitProductFolds', 'KitProductReviews'],
      ...['KitProductSpecs', 'KitProductStock', 'KitProductTrail', 'KitProductTrust'],
      ...['KitProductUpi', 'KitProductWriteUp', 'KitSizeGuide', 'KitSizeTable', 'KitTab'],
      ...['KitTabs', 'MainProduct', 'StickyAtc'],
    ],
  },
]
