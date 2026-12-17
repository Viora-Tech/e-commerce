/** Waimers section converters by Liquid section type (`sections/<type>.liquid`). */
import { imageGallery, imageWithText, journey, reviewStack, statCounter } from './about'
import { announcementBar } from './announcement-bar'
import { brandLab } from './brand-lab'
import { mainCart } from './cart'
import { categoryPanels } from './category-panels'
import { contactForm } from './contact'
import { cookieBanner } from './cookie-banner'
import { discordCta } from './discord-cta'
import { dropReveal } from './drop-reveal'
import { dropsTeaser } from './drops-teaser'
import { featuredCarousel } from './featured-carousel'
import { footer } from './footer'
import { conciergeForm, guideEntry, guideEssentials, guideRanking } from './guides'
import { header } from './header'
import { heroCarousel } from './hero-carousel'
import type { Ctx, LiquidProps, Node } from './kit'
import { latestDrop } from './latest-drop'
import { mainCollection, mainSearch, relatedCollections } from './listing'
import { logoCarousel } from './logo-carousel'
import { mainProduct } from './main-product'
import { mobileDock } from './mobile-dock'
import { newsletter } from './newsletter'
import { notesSeries } from './notes-series'
import {
  articleSeries,
  collapsibleContent,
  main404,
  mainArticle,
  mainBlog,
  mainPage,
  reviews,
} from './pages'
import { perfectMatch } from './perfect-match'
import { relatedProducts, sizeGuide, sizeTable, stickyAtc } from './product-rest'
import { productTabs } from './product-tabs'
import { promoBento } from './promo-bento'
import { reviewsShowcase } from './reviews-showcase'
import { shipsToday } from './ships-today'
import { signupPopup } from './signup-popup'
import { socialWall } from './social-wall'
import { hallOfFame, preorderUpdates, roadmap } from './special-pages'
import { tabbedProducts } from './tabbed-products'

export const CONVERTERS: Record<string, (p: LiquidProps, ctx: Ctx) => Node> = {
  'hero-carousel': heroCarousel,
  'ships-today': shipsToday,
  'category-panels': categoryPanels,
  'tabbed-products': tabbedProducts,
  'featured-carousel': featuredCarousel,
  'promo-bento': promoBento,
  'latest-drop': latestDrop,
  'drops-teaser': dropsTeaser,
  'perfect-match': perfectMatch,
  'reviews-showcase': reviewsShowcase,
  'brand-lab': brandLab,
  'logo-carousel': logoCarousel,
  'drop-reveal': dropReveal,
  'notes-series': notesSeries,
  'social-wall': socialWall,
  'discord-cta': discordCta,
  'announcement-bar': announcementBar,
  header,
  newsletter,
  footer,
  'mobile-dock': mobileDock,
  'cookie-banner': cookieBanner,
  'signup-popup': signupPopup,
  'main-product': mainProduct,
  'main-collection': mainCollection,
  'main-search': mainSearch,
  'main-cart': mainCart,
  'related-collections': relatedCollections,
  'product-size-guide': sizeGuide,
  'product-size-table': sizeTable,
  'product-tabs': productTabs,
  'related-products': relatedProducts,
  'sticky-atc': stickyAtc,
  'image-with-text': imageWithText,
  'stat-counter': statCounter,
  'review-stack': reviewStack,
  'image-gallery': imageGallery,
  // The About page's has no words over it and stands side by side.
  'roadmap-timeline': (p, ctx) => (p.intro ? roadmap(p, ctx) : journey(p, ctx)),
  'contact-form': contactForm,
  'collapsible-content': collapsibleContent,
  'main-page': mainPage,
  reviews,
  'main-blog': mainBlog,
  'main-article': mainArticle,
  'article-series': articleSeries,
  'main-404': main404,
  'guide-ranking': guideRanking,
  'guide-essentials': guideEssentials,
  'guide-entry': guideEntry,
  'concierge-form': conciergeForm,
  'hall-of-fame': hallOfFame,
  'preorder-updates': preorderUpdates,
}
