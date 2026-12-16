/**
 * Newsletter (`sections/newsletter.liquid`): a dark card on the page with the words at the left
 * and, at the right, what the shopper wants to hear about and the email box.
 *
 * Sizes from `section-newsletter.css`: 40 px above and below the card's content and 48 px beside
 * it (32 on a phone), the two halves up to 560 px wide and 32 px apart, 12 px between lines.
 */
import { type Ctx, type LiquidProps, type Node, para, scheme, space, title } from './kit'

const text = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .trim()

export function newsletter(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const eyebrow = text(p.eyebrow)
  const heading = text(p.heading)
  const words = text(p.text)
  const topics = (p.blocks ?? [])
    .map((b) => ({ label: text(b.settings.label), tag: text(b.settings.tag) }))
    .filter((topic) => topic.label)
  return n(
    'KitSection',
    {
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 32),
      // Nothing under it on a phone, where the footer starts with space of its own.
      paddingBottom: { mobile: 0, tablet: space(p.padding_bottom, 32) },
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Card',
          scheme: scheme(p),
          surface: 'panel',
          glow: 'right',
          direction: 'row',
          stackOnPhone: true,
          align: 'center',
          justify: 'between',
          gap: 32,
          width: 'fill',
          mobileWidth: 'fill',
          padding: { top: 40, bottom: 40, left: 48, right: 48 },
          phonePadding: 32,
          phoneSidePadding: 24,
        },
        [
          n(
            'BlocksGroup',
            {
              _name: 'Words',
              gap: 12,
              width: 'fill',
              mobileWidth: 'fill',
              maxWidth: 560,
              // The theme's paragraph keeps its own 20 px below it.
              padding: { top: 0, bottom: 20, left: 0, right: 0 },
            },
            [
              ...(eyebrow
                ? [
                    n('BlocksText', {
                      body: para(eyebrow),
                      look: 'overline',
                      tone: 'tint',
                      dot: true,
                    }),
                  ]
                : []),
              ...(heading ? [title(ctx, heading)] : []),
              ...(words ? [n('BlocksText', { body: para(words), look: 'lead' })] : []),
            ],
          ),
          n(
            'BlocksGroup',
            { _name: 'Sign up', width: 'fill', mobileWidth: 'fill', maxWidth: 560 },
            [
              n('BlocksEmailSignup', {
                heading: '',
                look: 'pill',
                placeholder: t('newsletter.email_placeholder') || 'Your email address',
                button: t('newsletter.submit') || 'Subscribe',
                topics,
                topicsHeading: topics.length ? t('newsletter.interests_legend') : '',
                note: text(p.reassurance),
              }),
            ],
          ),
        ],
      ),
    ],
  )
}
