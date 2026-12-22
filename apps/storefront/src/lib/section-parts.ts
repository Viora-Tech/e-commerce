'use client'

/**
 * The browser parts of our sections, each fetched only by a page that draws it.
 *
 * A server component's client components all land in its route's own download, drawn or not, and an
 * `import()` on the server does not change that (measured on Next 16.5 with Turbopack). An
 * `import()` in a client module does: the page's HTML is complete as before, its head preloads the
 * files of the parts it drew, and the others are never asked for.
 *
 * Stands in for `@commerce/blocks/parts` (see there) through `turbopack.resolveAlias`. Every line
 * spells its `import()` out, because Next reads it from there to preload the file. No `loading`
 * here on purpose: that adds a Suspense boundary, and its fallback could show.
 */
import dynamic from 'next/dynamic'

// add-ons
export const KitAddOns = dynamic(() =>
  import('@commerce/blocks/parts/add-ons').then((m) => m.KitAddOns),
)

// announcement
export const AnnouncementRotator = dynamic(() =>
  import('@commerce/blocks/parts/announcement').then((m) => m.AnnouncementRotator),
)
export const Marquee = dynamic(() =>
  import('@commerce/blocks/parts/announcement').then((m) => m.Marquee),
)

// blocks-forms
export const BlocksEmailSignup = dynamic(() =>
  import('@commerce/blocks/parts/blocks-forms').then((m) => m.BlocksEmailSignup),
)
export const KitFormStatus = dynamic(() =>
  import('@commerce/blocks/parts/blocks-forms').then((m) => m.KitFormStatus),
)

// blocks-header
export const BlocksDismiss = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksDismiss),
)
export const BlocksHeaderState = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksHeaderState),
)
export const BlocksMenuBar = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksMenuBar),
)
export const BlocksMenuDrawer = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksMenuDrawer),
)
export const BlocksMenuFold = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksMenuFold),
)
export const BlocksMobileMenu = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksMobileMenu),
)
export const BlocksSearchPanel = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.BlocksSearchPanel),
)
export const KitDropdown = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.KitDropdown),
)
export const KitMarketPicker = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.KitMarketPicker),
)
export const KitThemeRow = dynamic(() =>
  import('@commerce/blocks/parts/blocks-header').then((m) => m.KitThemeRow),
)

// browse
export const BlocksBrowseFilters = dynamic(() =>
  import('@commerce/blocks/parts/browse').then((m) => m.BlocksBrowseFilters),
)
export const BlocksBrowseSort = dynamic(() =>
  import('@commerce/blocks/parts/browse').then((m) => m.BlocksBrowseSort),
)
export const BlocksBrowseSortMenu = dynamic(() =>
  import('@commerce/blocks/parts/browse').then((m) => m.BlocksBrowseSortMenu),
)

// cart-page
export const BlocksCartCheckoutLink = dynamic(() =>
  import('@commerce/blocks/parts/cart-page').then((m) => m.BlocksCartCheckoutLink),
)
export const BlocksCartPageFree = dynamic(() =>
  import('@commerce/blocks/parts/cart-page').then((m) => m.BlocksCartPageFree),
)
export const BlocksCartPageLines = dynamic(() =>
  import('@commerce/blocks/parts/cart-page').then((m) => m.BlocksCartPageLines),
)
export const BlocksCartPageNote = dynamic(() =>
  import('@commerce/blocks/parts/cart-page').then((m) => m.BlocksCartPageNote),
)
export const BlocksCartPageSummary = dynamic(() =>
  import('@commerce/blocks/parts/cart-page').then((m) => m.BlocksCartPageSummary),
)

// faq
export const FaqAccordion = dynamic(() =>
  import('@commerce/blocks/parts/faq').then((m) => m.FaqAccordion),
)

// featured-carousel
export const FeaturedCarousel = dynamic(() =>
  import('@commerce/blocks/parts/featured-carousel').then((m) => m.FeaturedCarousel),
)

// featured-product
export const FeaturedProduct = dynamic(() =>
  import('@commerce/blocks/parts/featured-product').then((m) => m.FeaturedProduct),
)

// floating-buttons
export const MobileDock = dynamic(() =>
  import('@commerce/blocks/parts/floating-buttons').then((m) => m.MobileDock),
)
export const WhatsappChat = dynamic(() =>
  import('@commerce/blocks/parts/floating-buttons').then((m) => m.WhatsappChat),
)

// hero-carousel
export const HeroCarousel = dynamic(() =>
  import('@commerce/blocks/parts/hero-carousel').then((m) => m.HeroCarousel),
)

// image-comparison
export const ImageComparison = dynamic(() =>
  import('@commerce/blocks/parts/image-comparison').then((m) => m.ImageComparison),
)

// kit-carousel
export const BlocksSlideVideo = dynamic(() =>
  import('@commerce/blocks/parts/kit-carousel').then((m) => m.BlocksSlideVideo),
)
export const InViewVideo = dynamic(() =>
  import('@commerce/blocks/parts/kit-carousel').then((m) => m.InViewVideo),
)
export const KitCarouselControls = dynamic(() =>
  import('@commerce/blocks/parts/kit-carousel').then((m) => m.KitCarouselControls),
)
export const KitFilmControls = dynamic(() =>
  import('@commerce/blocks/parts/kit-carousel').then((m) => m.KitFilmControls),
)
export const KitSlideNumber = dynamic(() =>
  import('@commerce/blocks/parts/kit-carousel').then((m) => m.KitSlideNumber),
)

// kit-later
export const KitLater = dynamic(() =>
  import('@commerce/blocks/parts/kit-later').then((m) => m.KitLater),
)
export const KitLaterPiece = dynamic(() =>
  import('@commerce/blocks/parts/kit-later').then((m) => m.KitLaterPiece),
)

// kit-photos
export const KitPhotoBrowser = dynamic(() =>
  import('@commerce/blocks/parts/kit-photos').then((m) => m.KitPhotoBrowser),
)
export const KitPhotos = dynamic(() =>
  import('@commerce/blocks/parts/kit-photos').then((m) => m.KitPhotos),
)

// kit-product
export const KitProductLink = dynamic(() =>
  import('@commerce/blocks/parts/kit-product').then((m) => m.KitProductLink),
)
export const KitProductPicture = dynamic(() =>
  import('@commerce/blocks/parts/kit-product').then((m) => m.KitProductPicture),
)
export const KitProductScope = dynamic(() =>
  import('@commerce/blocks/parts/kit-product').then((m) => m.KitProductScope),
)

// kit-reviews
export const KitReviewWall = dynamic(() =>
  import('@commerce/blocks/parts/kit-reviews').then((m) => m.KitReviewWall),
)
export const KitReviewWrite = dynamic(() =>
  import('@commerce/blocks/parts/kit-reviews').then((m) => m.KitReviewWrite),
)

// kit-small
export const KitAccordionRows = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitAccordionRows),
)
export const KitCountdown = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitCountdown),
)
export const KitMarqueeMotion = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitMarqueeMotion),
)
export const KitPopupControls = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitPopupControls),
)
export const KitPostProvider = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitPostProvider),
)
export const KitPostText = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitPostText),
)
export const KitRollingWord = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitRollingWord),
)
export const KitScoreNumber = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitScoreNumber),
)
export const KitStarField = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitStarField),
)
export const KitStickyControls = dynamic(() =>
  import('@commerce/blocks/parts/kit-small').then((m) => m.KitStickyControls),
)

// kit-tabs
export const KitTabRow = dynamic(() =>
  import('@commerce/blocks/parts/kit-tabs').then((m) => m.KitTabRow),
)
export const KitTabsControls = dynamic(() =>
  import('@commerce/blocks/parts/kit-tabs').then((m) => m.KitTabsControls),
)
export const KitTabsHeading = dynamic(() =>
  import('@commerce/blocks/parts/kit-tabs').then((m) => m.KitTabsHeading),
)

// kit-unbox
export const KitUnboxMotion = dynamic(() =>
  import('@commerce/blocks/parts/kit-unbox').then((m) => m.KitUnboxMotion),
)

// library
export const BorderBeam = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.BorderBeam),
)
export const LogoMarquee = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.LogoMarquee),
)
export const MagicCard = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.MagicCard),
)
export const NewsletterBand = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.NewsletterBand),
)
export const NumberTicker = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.NumberTicker),
)
export const ProductLaunch = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.ProductLaunch),
)
export const RetroGrid = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.RetroGrid),
)
export const SpotlightHero = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.SpotlightHero),
)
export const StoreLocator = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.StoreLocator),
)
export const TabsSwitcher = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.TabsSwitcher),
)
export const TestimonialMarquee = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.TestimonialMarquee),
)
export const VideoHero = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.VideoHero),
)
export const WordRotate = dynamic(() =>
  import('@commerce/blocks/parts/library').then((m) => m.WordRotate),
)

// newsletter
export const Newsletter = dynamic(() =>
  import('@commerce/blocks/parts/newsletter').then((m) => m.Newsletter),
)

// predictive-search
export const BlocksPredictiveSearch = dynamic(() =>
  import('@commerce/blocks/parts/predictive-search').then((m) => m.BlocksPredictiveSearch),
)

// product-card
export const BlocksCardBadge = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardBadge),
)
export const BlocksCardImage = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardImage),
)
export const BlocksCardPrice = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardPrice),
)
export const BlocksCardProvider = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardProvider),
)
export const BlocksCardQuickAdd = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardQuickAdd),
)
export const BlocksCardRating = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardRating),
)
export const BlocksCardRoot = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardRoot),
)
export const BlocksCardSwatches = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardSwatches),
)
export const BlocksCardTitle = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardTitle),
)
export const BlocksCardWishlist = dynamic(() =>
  import('@commerce/blocks/parts/product-card').then((m) => m.BlocksCardWishlist),
)

// product-page
export const BlocksPdpBuy = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpBuy),
)
export const BlocksPdpDelivery = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpDelivery),
)
export const BlocksPdpDescription = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpDescription),
)
export const BlocksPdpGallery = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpGallery),
)
export const BlocksPdpPrice = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpPrice),
)
export const BlocksPdpRating = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpRating),
)
export const BlocksPdpShare = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpShare),
)
export const BlocksPdpStock = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpStock),
)
export const BlocksPdpTitle = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpTitle),
)
export const BlocksPdpVariants = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksPdpVariants),
)
export const BlocksProductProvider = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.BlocksProductProvider),
)
export const KitProductEmi = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.KitProductEmi),
)
export const KitProductStock = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.KitProductStock),
)
export const KitProductTrust = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.KitProductTrust),
)
export const KitProductUpi = dynamic(() =>
  import('@commerce/blocks/parts/product-page').then((m) => m.KitProductUpi),
)

// product-sections
export const ProductTabs = dynamic(() =>
  import('@commerce/blocks/parts/product-sections').then((m) => m.ProductTabs),
)
export const ShipsToday = dynamic(() =>
  import('@commerce/blocks/parts/product-sections').then((m) => m.ShipsToday),
)
export const StickyAtc = dynamic(() =>
  import('@commerce/blocks/parts/product-sections').then((m) => m.StickyAtc),
)

// product-view
export const ProductView = dynamic(() =>
  import('@commerce/blocks/parts/product-view').then((m) => m.ProductView),
)

// review-sections
export const ProductQuestions = dynamic(() =>
  import('@commerce/blocks/parts/review-sections').then((m) => m.ProductQuestions),
)
export const ReviewsCarousel = dynamic(() =>
  import('@commerce/blocks/parts/review-sections').then((m) => m.ReviewsCarousel),
)
export const ReviewsPhotoGrid = dynamic(() =>
  import('@commerce/blocks/parts/review-sections').then((m) => m.ReviewsPhotoGrid),
)
export const ReviewsWall = dynamic(() =>
  import('@commerce/blocks/parts/review-sections').then((m) => m.ReviewsWall),
)

// reviews
export const ReviewsWidget = dynamic(() =>
  import('@commerce/blocks/parts/reviews').then((m) => m.ReviewsWidget),
)

// reviews-showcase
export const AnimatedTooltip = dynamic(() =>
  import('@commerce/blocks/parts/reviews-showcase').then((m) => m.AnimatedTooltip),
)
export const ReviewsBrowser = dynamic(() =>
  import('@commerce/blocks/parts/reviews-showcase').then((m) => m.ReviewsBrowser),
)
export const ReviewsScore = dynamic(() =>
  import('@commerce/blocks/parts/reviews-showcase').then((m) => m.ReviewsScore),
)

// signup-popup
export const SignupPopup = dynamic(() =>
  import('@commerce/blocks/parts/signup-popup').then((m) => m.SignupPopup),
)

// size-guide
export const ProductSizeGuide = dynamic(() =>
  import('@commerce/blocks/parts/size-guide').then((m) => m.ProductSizeGuide),
)
export const ProductSizeTable = dynamic(() =>
  import('@commerce/blocks/parts/size-guide').then((m) => m.ProductSizeTable),
)

// social-wall
export const SocialWall = dynamic(() =>
  import('@commerce/blocks/parts/social-wall').then((m) => m.SocialWall),
)

// store-header
export const FooterNewsletter = dynamic(() =>
  import('@commerce/blocks/parts/store-header').then((m) => m.FooterNewsletter),
)
export const HeaderDrawer = dynamic(() =>
  import('@commerce/blocks/parts/store-header').then((m) => m.HeaderDrawer),
)
export const HeaderNav = dynamic(() =>
  import('@commerce/blocks/parts/store-header').then((m) => m.HeaderNav),
)
export const StickyHeader = dynamic(() =>
  import('@commerce/blocks/parts/store-header').then((m) => m.StickyHeader),
)

// tabbed-products
export const TabbedProducts = dynamic(() =>
  import('@commerce/blocks/parts/tabbed-products').then((m) => m.TabbedProducts),
)

// zero-drift-small
export const Card3dContainer = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.Card3dContainer),
)
export const DiscordCtaStars = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.DiscordCtaStars),
)
export const DropRevealHost = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.DropRevealHost),
)
export const FocusCards = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.FocusCards),
)
export const LogoCarouselTrack = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.LogoCarouselTrack),
)
export const PerfectMatchRing = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.PerfectMatchRing),
)
export const PerfectMatchWord = dynamic(() =>
  import('@commerce/blocks/parts/zero-drift-small').then((m) => m.PerfectMatchWord),
)
