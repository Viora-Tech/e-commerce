/**
 * Phone bottom bar (`sections/mobile-dock.liquid`): its links as the Mobile dock section, which
 * adds the cart with its count last. The floating glass look is the theme's own styling.
 */
import type { Ctx, LiquidProps, Node } from './kit'

/** The theme's cart drawing is our trolley. */
const icon = (name: string) => (name === 'cart' ? 'trolley' : name)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function mobileDock(p: LiquidProps, { n }: Ctx): Node {
  return n('MobileDock', {
    tight: true,
    links: (p.blocks ?? [])
      .map(({ settings: s }) => ({
        icon: icon(text(s.icon)),
        label: text(s.label),
        url: text(s.url),
      }))
      .filter((l) => l.label && l.url),
  })
}
