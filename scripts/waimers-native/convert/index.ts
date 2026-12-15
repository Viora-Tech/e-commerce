/** Waimers section converters by Liquid section type (`sections/<type>.liquid`). */
import { categoryPanels } from './category-panels'
import { featuredCarousel } from './featured-carousel'
import type { Ctx, LiquidProps, Node } from './kit'
import { shipsToday } from './ships-today'
import { tabbedProducts } from './tabbed-products'

export const CONVERTERS: Record<string, (p: LiquidProps, ctx: Ctx) => Node> = {
  'ships-today': shipsToday,
  'category-panels': categoryPanels,
  'tabbed-products': tabbedProducts,
  'featured-carousel': featuredCarousel,
}
