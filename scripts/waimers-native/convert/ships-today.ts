/**
 * Ships today strip (`sections/ships-today.liquid`): one card of equal cells with hairlines between,
 * stacked under each other on a phone, each an icon on a tile and a line. The in-stock count is a
 * Product count block (its own icon, hidden when nothing is in stock). The lead line is a Countdown
 * to the cut-off in its strip look: Waimers' copy reads the same before and after.
 *
 * As live (`revamp-home.liquid`): 16 px above the card, 12 on a phone.
 */
import { type Ctx, type LiquidProps, type Node, para, scheme, space } from './kit'

const ICONS: Record<string, string> = {
  payment: 'card',
  delivery: 'truck',
  shipping: 'box',
  shield: 'shield',
  guaranteed: 'award',
  location: 'location',
  whatsapp: 'whatsapp',
  bolt: 'flash',
}

/** One cell: an icon in the accent colour on its tile, and a block of words. */
const fact = ({ n }: Ctx, icon: string, words: Node) =>
  n('BlocksGroup', { direction: 'row', align: 'center', gap: 12, stackOnPhone: false }, [
    n('BlocksIcon', { icon, size: 'small', label: '', accent: true, tile: true }),
    words,
  ])

export function shipsToday(p: LiquidProps, ctx: Ctx): Node {
  const lead = ctx.t('sections.ships_today.before').replace('{{ time }}', '{time}')
  const count = ctx.t('sections.ships_today.count').replace('{{ count }}', '{count}')
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 0,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top) + 16,
      paddingBottom: space(p.padding_bottom),
    },
    [
      ctx.n(
        'BlocksGroup',
        {
          _name: 'Promises',
          direction: 'row',
          mobileWidth: 'fill',
          gap: 0,
          surface: 'card',
          separator: 'cells',
        },
        [
          fact(
            ctx,
            'clock',
            ctx.n('KitCountdown', {
              mode: 'daily',
              cutoffHour: typeof p.cutoff_hour === 'number' ? p.cutoff_hour : 12,
              before: lead,
              after: ctx
                .t('sections.ships_today.after')
                .replace('{{ cutoff }}', `${p.cutoff_hour ?? 12}:00`),
              look: 'strip',
            }),
          ),
          ...(typeof p.collection === 'string' && p.collection
            ? [
                ctx.n('KitStockCount', {
                  collection: p.collection,
                  ...(count ? { text: count } : {}),
                  icon: 'storeFilled',
                  tile: true,
                  link: true,
                }),
              ]
            : []),
          ...(p.blocks ?? []).map((b) =>
            fact(
              ctx,
              ICONS[String(b.settings.icon)] ?? 'check',
              ctx.n('BlocksText', { body: para(String(b.settings.text ?? '')), tone: 'full' }),
            ),
          ),
        ],
      ),
    ],
  )
}
