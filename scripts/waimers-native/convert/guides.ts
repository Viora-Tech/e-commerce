/**
 * The buying guides (picks, what matters, the advice form) and Find your match. The guides' finder
 * quiz itself stays the theme's own section: it reads its products and filters with a script, and
 * the Find your match answers open it with `?answer=`.
 *
 * Sizes from `section-guide-*.css`, `section-concierge-form.css` and `revamp-tweaks.liquid`.
 */
import { band, banner, rich, text } from './content'
import { type Ctx, kicker, type LiquidProps, type Node, para, safeText, title } from './kit'
import { productCard } from './product-card'

const NAME = { size: 'h4', level: 'h3', look: 'tight' }
const CARD = { surface: 'card', mobileWidth: 'fill', height: 'fill' }

/** A section's title with its line of text under it, no wider than `maxWidth`. */
function intro(ctx: Ctx, p: LiquidProps, maxWidth: number): Node[] {
  const { n } = ctx
  const words = rich(p.intro)
  return text(p.heading) || words
    ? [
        n('BlocksGroup', { _name: 'Heading', gap: 12, maxWidth, mobileWidth: 'fill' }, [
          ...(text(p.heading) ? [title(ctx, text(p.heading))] : []),
          ...(words ? [n('BlocksText', { body: words, look: 'page' })] : []),
        ]),
      ]
    : []
}

const pick = (ctx: Ctx, productHandle: string): Node => {
  const card = productCard(ctx)
  return { ...card, props: { ...card.props, productHandle, even: false } }
}

export function guideRanking(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(
    ctx,
    p,
    {
      top: { mobile: 120, tablet: 128, desktop: 136 },
      bottom: { mobile: 144, tablet: 152, desktop: 160 },
      gap: 40,
    },
    [
      ...intro(ctx, p, 640),
      n(
        'BlocksGrid',
        { columns: 3, tabletColumns: 3, phoneColumns: '1', gap: 24, phoneGap: 32 },
        (p.blocks ?? []).map(({ settings: s }) =>
          n(
            'BlocksGroup',
            {
              ...CARD,
              _name: text(s.name) || 'Pick',
              mark: text(s.rank_label),
              gap: 12,
              padding: 20,
              phonePadding: 14,
            },
            [
              ...(text(s.product) ? [pick(ctx, text(s.product))] : []),
              n('BlocksHeading', { text: text(s.name), ...NAME }),
              n('BlocksText', { body: rich(s.verdict), look: 'page' }),
            ],
          ),
        ),
      ),
    ],
  )
}

export function guideEssentials(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 72, bottom: 96, gap: 32 }, [
    ...intro(ctx, p, 768),
    n(
      'BlocksGrid',
      { columns: 3, tabletColumns: 2, phoneColumns: '1', gap: 24, phoneGap: 16 },
      (p.blocks ?? []).map(({ settings: s }) =>
        n(
          'BlocksGroup',
          {
            ...CARD,
            _name: text(s.title) || 'Point',
            gap: 12,
            align: 'start',
            padding: 24,
            phonePadding: 16,
          },
          [
            n('BlocksIcon', { icon: text(s.icon), size: 'small', label: '', square: true }),
            n('BlocksHeading', { text: text(s.title), ...NAME }),
            n('BlocksText', { body: rich(s.text), look: 'lead' }),
          ],
        ),
      ),
    ),
  ])
}

/**
 * The advice form: live's fields and post names. On a guide the shopper is already looking for
 * one kind of thing, sent along unseen; elsewhere the list starts on its last, least certain answer.
 */
export function conciergeForm(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const word = (key: string, fallback: string) => t(`sections.concierge.${key}`) || fallback
  const preset = text(p.category_preset)
  const kinds = (p.blocks ?? []).map(({ settings: s }) => text(s.label)).filter(Boolean)
  const choices = [...kinds.slice(-1), ...kinds.slice(0, -1)]
  const field = (props: Record<string, unknown>) =>
    n('KitFormField', { required: false, placeholder: '', ...props })
  const edge = { mobile: 48, tablet: 56, desktop: 64 }
  return band(ctx, p, { top: edge, bottom: edge }, [
    n(
      'BlocksGroup',
      { _name: 'Advice', surface: 'card', mobileWidth: 'fill', padding: 40, phonePadding: 20 },
      [
        n('KitColumns', { columns: 2, ratio: 'words', gap: 64 }, [
          n('BlocksGroup', { _name: 'Words', width: 'fill', mobileWidth: 'fill', gap: 8 }, [
            n('BlocksHeading', { text: text(p.heading), size: 'h2', look: 'cardName' }),
            n('BlocksText', { body: rich(p.intro), look: 'lead' }),
          ]),
          n(
            'KitForm',
            {
              look: 'soft',
              note: word('required_hint', '* Required'),
              button: word('submit', 'Send'),
              thanks: `${word('success_heading', 'Got it, thanks!')} ${word('success_text', 'We will reply by email.')}`,
              error: word('error_heading', 'That did not send. Check the fields and try again.'),
            },
            [
              ...(preset
                ? [field({ label: 'Looking for', kind: 'other', input: 'fixed', options: preset })]
                : []),
              field({
                label: word('name_label', 'Name'),
                kind: 'name',
                required: true,
                half: true,
              }),
              field({
                label: word('phone_label', 'Phone'),
                kind: 'phone',
                required: true,
                half: true,
              }),
              field({ label: word('email_label', 'Email'), kind: 'email', required: true }),
              ...(!preset && kinds.length
                ? [
                    field({
                      label: word('category_label', 'What are you looking for?'),
                      kind: 'other',
                      input: 'select',
                      savedAs: 'Looking for',
                      options: choices.join('\n'),
                      firstChosen: true,
                    }),
                  ]
                : []),
              field({
                label: word('details_label', 'Tell us what you are after'),
                kind: 'message',
                required: true,
                placeholder: word('details_placeholder', ''),
              }),
              field({
                label: word('budget_label', 'Budget (optional)'),
                kind: 'other',
                input: 'text',
                savedAs: 'Budget',
              }),
            ],
          ),
        ]),
      ],
    ),
  ])
}

/** A chip line, `answer|words`. */
const chipsOf = (v: unknown) =>
  text(v)
    .split('\n')
    .map((line) => line.split('|').map((bit) => bit.trim()))
    .flatMap(([answer = '', words = '']) => (answer ? [{ answer, words: words || answer }] : []))

export function guideEntry(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const start = t('sections.guide_entry.start') || 'Or start from the top'
  return band(ctx, p, { top: 72, bottom: 96 }, [
    banner(ctx, {
      heading: text(p.heading),
      words: rich(p.text),
      over: text(p.eyebrow) ? [kicker(ctx, text(p.eyebrow))] : [],
    }),
    n(
      'BlocksGrid',
      { columns: 3, phoneColumns: '1', gap: 16 },
      (p.blocks ?? []).map(({ settings: s }) => {
        const page = `/pages/${text(s.page)}`
        return n(
          'BlocksGroup',
          { ...CARD, _name: text(s.title) || 'Guide', gap: 12, padding: 32 },
          [
            n('BlocksIcon', { icon: text(s.icon), size: 'small', label: '', disc: true }),
            n('BlocksHeading', { text: text(s.title), size: 'h2', look: 'cardName' }),
            n('BlocksText', { body: rich(s.question), look: 'lead' }),
            n(
              'BlocksGroup',
              {
                _name: 'Answers',
                direction: 'row',
                stackOnPhone: false,
                wrap: true,
                gap: 8,
                padding: { top: 8, bottom: 0, left: 0, right: 0 },
              },
              chipsOf(s.chips).map(({ answer, words }) =>
                n(
                  'BlocksGroup',
                  {
                    _name: words,
                    borderStyle: 'solid',
                    radius: 100,
                    hover: 'lift',
                    link: `${page}?answer=${encodeURIComponent(answer)}`,
                    padding: { top: 8, bottom: 8, left: 16, right: 16 },
                  },
                  [n('BlocksText', { body: para(words), look: 'itemTitle', tone: 'full' })],
                ),
              ),
            ),
            n('BlocksText', {
              body: `<p><a href="${page}">${safeText(start)} →</a></p>`,
              look: 'compact',
            }),
          ],
        )
      }),
    ),
  ])
}
