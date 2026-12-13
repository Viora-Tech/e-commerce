/** Waimers section converters by Liquid section type (`sections/<type>.liquid`). */
import type { Ctx, LiquidProps, Node } from './kit'
import { shipsToday } from './ships-today'

export const CONVERTERS: Record<string, (p: LiquidProps, ctx: Ctx) => Node> = {
  'ships-today': shipsToday,
}
