/**
 * What the content pages share: the banner each one opens with, the panel of a form or a card, and
 * the theme's own links as paths. Sizes from `snippets/revamp-pages.liquid`.
 */
import { type Ctx, type LiquidProps, type Node, para, scheme, space, title } from './kit'

export const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A Liquid rich text setting as it is, or plain words as one paragraph. */
export const rich = (v: unknown) => {
  const words = text(v)
  return !words || words.startsWith('<') ? words : para(words)
}

/** `shopify://collections/mice` as a path. */
export const path = (v: unknown) => text(v).replace(/^shopify:\/\//, '/')

type Space = number | { mobile: number; tablet: number; desktop: number }

/** A page section: one column on the page width. */
export const band = (
  { n }: Ctx,
  p: LiquidProps,
  { top, bottom, ...props }: { top?: Space; bottom?: Space } & Record<string, unknown>,
  children: Node[],
) =>
  n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      align: 'stretch',
      contentWidth: 'wide',
      gap: 24,
      paddingTop: top ?? space(p.padding_top, 48),
      paddingBottom: bottom ?? space(p.padding_bottom, 80),
      ...props,
    },
    children,
  )

/** The panel a page opens with: its title, and a few words no wider than 44rem. */
export function banner(
  ctx: Ctx,
  {
    heading,
    words,
    over = [],
    gap = 12,
  }: { heading: string; words?: string; over?: Node[]; gap?: number },
): Node {
  const { n } = ctx
  return n('BlocksGroup', { _name: 'Banner', surface: 'banner', mobileWidth: 'fill', gap }, [
    ...over,
    title(ctx, heading, { size: 'h1' }),
    ...(words
      ? [
          n('BlocksGroup', { _name: 'Words', maxWidth: 704, mobileWidth: 'fill' }, [
            n('BlocksText', { body: words, look: 'page' }),
          ]),
        ]
      : []),
  ])
}
