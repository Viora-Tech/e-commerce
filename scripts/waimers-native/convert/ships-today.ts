/**
 * Ships today strip (`sections/ships-today.liquid`): one centred row of facts, each an icon and a
 * line, on the section's scheme between two hairlines. Waimers' copy makes the lead line static
 * ("Ships within 24-48 business hours", before and after the cut-off alike), so it is plain text.
 * Not carried over: the live in-stock count (the collection's availability count needs a loader).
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

const fact = (ctx: Ctx, c: Record<string, string>, icon: string, text: string): Node =>
  ctx.n('BlocksGroup', { direction: 'row', align: 'center', gap: 8, stackOnPhone: false }, [
    ctx.n('BlocksIcon', { icon, size: 'small', label: '', colours: { text: c.button ?? '' } }),
    ctx.n('BlocksText', {
      body: para(text),
      colours: { text: c.text_muted ?? '', background: '' },
    }),
  ])

export function shipsToday(p: LiquidProps, ctx: Ctx): Node {
  const lead = ctx.t('sections.ships_today.before').replace('{{ time }}', '…')
  const c = ctx.colours(scheme(p))
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'row',
      justify: 'center',
      align: 'center',
      wrap: true,
      stackOnPhone: false,
      gap: 24,
      paddingTop: px(p.padding_top) + 9,
      paddingBottom: px(p.padding_bottom) + 9,
      lines: true,
    },
    [
      fact(ctx, c, 'clock', lead),
      ...(p.blocks ?? []).map((b) =>
        fact(ctx, c, ICONS[String(b.settings.icon)] ?? 'check', String(b.settings.text ?? '')),
      ),
    ],
  )
}
