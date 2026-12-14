/**
 * Ships today strip (`sections/ships-today.liquid`): one centred row of facts on the section's
 * scheme between two hairlines, dots in the gaps, one sideways-scrolling line on a phone. Each
 * fact is a group of an icon and a line; the in-stock count is a Product count block (its own
 * icon, hidden when nothing is in stock). The lead line is a Countdown to the cut-off in its strip
 * look: Waimers' copy reads the same before and after ("Ships within 24-48 business hours"), but
 * the theme draws it bold until the cut-off and soft after it.
 *
 * Spacing from `section-ships-today.css`: 32 px column gap plus the dot's 4 px and its 16 + 8 px
 * after it (desktop); 12 px above and below the 14 px line (12 and 10 here: the Text block's line is 2 px taller and sits its words 1 px higher).
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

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

/**
 * One fact: an icon in the brand colour and a line, soft (muted) or full (the text colour). The
 * Icon block's small size is 20 px where the theme draws 18, so the gap is 6 px, not 8, to keep
 * the words where the theme puts them.
 */
const fact = (ctx: Ctx, iconColour: string, icon: string, body: string, tone: 'muted' | 'full') =>
  ctx.n('BlocksGroup', { direction: 'row', align: 'center', gap: 6, stackOnPhone: false }, [
    ctx.n('BlocksIcon', { icon, size: 'small', label: '', colours: { text: iconColour } }),
    ctx.n('BlocksText', { body, tone }),
  ])

export function shipsToday(p: LiquidProps, ctx: Ctx): Node {
  const lead = ctx.t('sections.ships_today.before').replace('{{ time }}', '…')
  const count = ctx.t('sections.ships_today.count').replace('{{ count }}', '{count}')
  const c = ctx.colours(scheme(p))
  const brand = c.button ?? ''
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'row',
      justify: 'center',
      align: 'center',
      wrap: true,
      stackOnPhone: false,
      separator: 'dot',
      scrollOnPhone: true,
      gap: 60,
      paddingTop: px(p.padding_top) + 12,
      paddingBottom: px(p.padding_bottom) + 10,
      lines: true,
    },
    [
      // The lead line: Countdown's strip look (bold until the cut-off, soft after, as the theme).
      ctx.n('BlocksGroup', { direction: 'row', align: 'center', gap: 6, stackOnPhone: false }, [
        ctx.n('BlocksIcon', { icon: 'clock', size: 'small', label: '', colours: { text: brand } }),
        ctx.n('KitCountdown', {
          mode: 'daily',
          cutoffHour: typeof p.cutoff_hour === 'number' ? p.cutoff_hour : 12,
          before: lead.replace('…', '{time}'),
          after: ctx
            .t('sections.ships_today.after')
            .replace('{{ cutoff }}', `${p.cutoff_hour ?? 12}:00`),
          look: 'strip',
        }),
      ]),
      ...(typeof p.collection === 'string' && p.collection
        ? [
            ctx.n('KitStockCount', {
              collection: p.collection,
              ...(count ? { text: count } : {}),
              icon: 'box',
              link: true,
            }),
          ]
        : []),
      ...(p.blocks ?? []).map((b) =>
        fact(
          ctx,
          brand,
          ICONS[String(b.settings.icon)] ?? 'check',
          para(String(b.settings.text ?? '')),
          'muted',
        ),
      ),
    ],
  )
}
