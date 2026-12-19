/**
 * The Roadmap, Hall of Fame and Pre-order updates pages.
 *
 * Sizes from `section-roadmap.css`, `section-hall-of-fame.css`, `section-preorder-updates.css` and
 * `snippets/revamp-pages.liquid`.
 */
import { timelineEntries } from './about'
import { band, banner, rich, text } from './content'
import { button, type Ctx, type LiquidBlock, type LiquidProps, type Node, para, title } from './kit'
import { productCard } from './product-card'

const EDGE = { mobile: 48, tablet: 64, desktop: 64 }

/**
 * Live reads the entries from the store's Roadmap list, and the section's own blocks while that is
 * empty, as it is in this store; here they are the timeline's.
 */
export function roadmap(p: LiquidProps, ctx: Ctx): Node {
  return band(ctx, p, { top: EDGE, bottom: EDGE }, [
    banner(ctx, { heading: text(p.heading), words: rich(p.intro) }),
    ctx.n('KitTimeline', {
      entries: timelineEntries(p),
      note: text(p.disclaimer),
      layout: 'line',
    }),
  ])
}

/** The card without its price and button: nothing here is for sale any more. */
function keepsake(ctx: Ctx): Node {
  const card = productCard(ctx, { button: false })
  const children = card.props.content as Node[]
  const details = children.map((child) =>
    child.props._name === 'Details'
      ? {
          ...child,
          props: {
            ...child.props,
            content: (child.props.content as Node[]).filter((b) => b.type === 'BlocksCardTitle'),
          },
        }
      : child,
  )
  return { ...card, props: { ...card.props, content: details } }
}

export function hallOfFame(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 48, bottom: 80 }, [
    n('BlocksGroup', { _name: 'Banner', surface: 'banner', mobileWidth: 'fill', gap: 16 }, [
      title(ctx, text(p.heading), { size: 'h1' }),
      n('BlocksText', { body: rich(p.body), look: 'page' }),
    ]),
    n(
      'BlocksProductGrid',
      {
        source: 'collection',
        collectionHandle: text(p.collection),
        limit: 24,
        columns: 4,
        phoneColumns: '2',
        gap: 24,
        rowGap: 40,
        phoneGap: 16,
        numbered: true,
      },
      [keepsake(ctx)],
    ),
  ])
}

const STAGE: Record<string, string> = {
  quality_check: 'step_quality',
  shipped_to_us: 'step_shipped',
  dispatching: 'step_dispatch',
}

/** One batch: its name and when it is expected, where it is now, and the latest news. */
function batch(ctx: Ctx, s: LiquidBlock['settings']): Node {
  const { n, t } = ctx
  const word = (key: string, fallback: string) => t(`sections.preorder_updates.${key}`) || fallback
  const expected = text(s.window)
  const news = rich(s.updates)
  const link = text(s.link)
  const linkLabel = text(s.link_label)
  return n(
    'BlocksGroup',
    {
      _name: text(s.title),
      surface: 'card',
      mobileWidth: 'fill',
      height: 'fill',
      gap: 24,
      padding: 32,
      phonePadding: 24,
    },
    [
      n('BlocksGroup', { _name: 'Name', direction: 'row', gap: 16, mobileWidth: 'fill' }, [
        n(
          'BlocksGroup',
          { _name: 'Title', width: 'fill', mobileWidth: 'fill', justify: 'center' },
          [n('BlocksHeading', { text: text(s.title), size: 'h3', level: 'h3', look: 'cardName' })],
        ),
        ...(expected
          ? [
              n(
                'BlocksGroup',
                {
                  _name: 'Expected',
                  surface: 'row',
                  radius: 8,
                  gap: 2,
                  align: 'start',
                  padding: { top: 8, bottom: 8, left: 12, right: 12 },
                },
                [
                  n('BlocksText', {
                    body: para(word('window_label', 'Expected')),
                    look: 'eyebrow',
                  }),
                  n('BlocksText', { body: para(expected), look: 'itemTitle', tone: 'full' }),
                ],
              ),
            ]
          : []),
      ]),
      n(
        'BlocksGroup',
        {
          _name: 'Status',
          direction: 'row',
          stackOnPhone: false,
          wrap: true,
          align: 'center',
          gap: 12,
        },
        [
          n('BlocksText', {
            body: para(word('now_label', 'Status')),
            look: 'eyebrow',
            tone: 'accent',
            dot: true,
          }),
          n('BlocksHeading', {
            text: word(STAGE[text(s.status)] ?? 'step_production', 'In production'),
            size: 'h3',
            level: 'p',
            look: 'cardName',
            caps: true,
          }),
        ],
      ),
      ...(news ? [n('BlocksDivider'), n('BlocksText', { body: news, look: 'page' })] : []),
      ...(link && linkLabel ? [button(ctx, 'clear', { label: linkLabel, href: link })] : []),
    ],
  )
}

/** A month parts the batches after it from the ones before, in the order the store put them. */
export function preorderUpdates(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const parts: { month: string; batches: LiquidBlock['settings'][] }[] = []
  for (const { type, settings } of p.blocks ?? []) {
    if (type === 'month') parts.push({ month: text(settings.label), batches: [] })
    else {
      if (!parts.length) parts.push({ month: '', batches: [] })
      parts.at(-1)?.batches.push(settings)
    }
  }
  return band(ctx, p, { top: EDGE, bottom: EDGE }, [
    banner(ctx, { heading: text(p.heading), words: rich(p.intro) }),
    n(
      'BlocksGroup',
      { _name: 'Batches', gap: 32, phoneGap: 24, mobileWidth: 'fill' },
      parts.map(({ month, batches }) =>
        n(
          'BlocksGroup',
          { _name: month || 'Batches', gap: 32, phoneGap: 24, mobileWidth: 'fill' },
          [
            ...(month
              ? [
                  n('BlocksGroup', { _name: 'Month', gap: 8, mobileWidth: 'fill' }, [
                    n('BlocksHeading', { text: month, size: 'h4', level: 'h2', look: 'tight' }),
                    n('BlocksDivider'),
                  ]),
                ]
              : []),
            ...(batches.length
              ? [
                  n(
                    'BlocksGrid',
                    { columns: 2, phoneColumns: '1', gap: 32, phoneGap: 24 },
                    batches.map((s) => batch(ctx, s)),
                  ),
                ]
              : []),
          ],
        ),
      ),
    ),
  ])
}
