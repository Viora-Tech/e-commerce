/**
 * The contact page (`sections/contact-form.liquid`): the form in a panel, and beside it how fast we
 * answer, when, WhatsApp, email and the social profiles.
 *
 * The form posts to the store's own contact action, as live does, with the same fields. The email
 * setting holds a note in square brackets after the address: live puts all of it in the link, here
 * the link is the address alone.
 *
 * Sizes from `snippets/revamp-pages.liquid`: 36 px inside the panels (20 on a phone), 16 px between
 * them, the second 26rem wide.
 */
import { band, rich, text } from './content'
import { type Ctx, type LiquidProps, type Node, para, title } from './kit'
import { socialLinks } from './social-links'

const PANEL = {
  surface: 'panel',
  width: 'fill',
  mobileWidth: 'fill',
  padding: 36,
  phonePadding: 20,
}

function fact({ n }: Ctx, icon: string, label: string, value: string): Node {
  return n('BlocksGroup', { _name: label, direction: 'row', stackOnPhone: false, gap: 12 }, [
    n('BlocksIcon', { icon, size: 'small', label: '', accent: true }),
    n('BlocksGroup', { gap: 2, width: 'fill', mobileWidth: 'fill' }, [
      n('BlocksText', { body: para(label), look: 'caption' }),
      n('BlocksText', { body: para(value), look: 'lead', tone: 'full' }),
    ]),
  ])
}

function channel({ n }: Ctx, icon: string, label: string, value: string, link: string): Node {
  return n(
    'BlocksGroup',
    {
      _name: label,
      surface: 'row',
      hover: 'lift',
      link,
      newTab: link.startsWith('http'),
      direction: 'row',
      stackOnPhone: false,
      align: 'center',
      gap: 12,
      mobileWidth: 'fill',
      padding: { top: 12, bottom: 12, left: 16, right: 16 },
    },
    [
      n('BlocksIcon', { icon, size: 'small', label: '', accent: true }),
      n('BlocksGroup', { gap: 0, width: 'fill', mobileWidth: 'fill' }, [
        n('BlocksText', { body: para(label), look: 'label', tone: 'full' }),
        n('BlocksText', { body: para(value), look: 'compact' }),
      ]),
    ],
  )
}

export function contactForm(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const word = (key: string, fallback: string) => t(`sections.contact.${key}`) || fallback
  const whatsapp = text(p.whatsapp_number)
  const email = text(p.contact_email)
  const address = email.match(/[^\s[\]<>]+@[^\s[\]<>]+/)?.[0] ?? ''
  const profiles = p.show_social === false ? [] : socialLinks(ctx)
  const facts = [
    ...(text(p.response_time)
      ? [
          fact(
            ctx,
            'truck',
            word('response_time_label', 'Typical reply time'),
            text(p.response_time),
          ),
        ]
      : []),
    ...(text(p.support_hours)
      ? [
          fact(
            ctx,
            'storeFilled',
            word('support_hours_label', 'Support hours'),
            text(p.support_hours),
          ),
        ]
      : []),
  ]
  const channels = [
    ...(whatsapp
      ? [
          channel(
            ctx,
            'whatsapp',
            'WhatsApp',
            whatsapp,
            `https://wa.me/${whatsapp.replace(/\D/g, '')}`,
          ),
        ]
      : []),
    ...(address
      ? [channel(ctx, 'pencil', word('email_us_label', 'Email us'), email, `mailto:${address}`)]
      : []),
  ]
  const field = (props: Record<string, unknown>) => n('KitFormField', { required: false, ...props })
  return band(ctx, p, {}, [
    n('KitColumns', { columns: 2, ratio: 'details', gap: 16 }, [
      n('BlocksGroup', { _name: 'Form', ...PANEL, gap: 40 }, [
        n('BlocksGroup', { _name: 'Heading', gap: 16, mobileWidth: 'fill' }, [
          title(ctx, text(p.heading), { size: 'h1' }),
          ...(text(p.intro)
            ? [
                n('BlocksGroup', { _name: 'Words', maxWidth: 704, mobileWidth: 'fill' }, [
                  n('BlocksText', { body: rich(p.intro), look: 'page' }),
                ]),
              ]
            : []),
        ]),
        n(
          'KitForm',
          {
            look: 'soft',
            note: '* Required',
            button: 'Send message',
            thanks: 'Thanks, we have your message and will reply to the email address you gave us.',
            error: 'Your message was not sent. Please try again.',
          },
          [
            field({ label: 'Your name', kind: 'name', required: true }),
            field({ label: 'Email', kind: 'email', required: true }),
            field({
              label: 'Phone (optional)',
              kind: 'phone',
              help: 'Any format is fine: +91 98765 43210, 098765 43210 or 9876543210.',
            }),
            field({ label: 'How can we help?', kind: 'message', required: true }),
          ],
        ),
      ]),
      n('BlocksGroup', { _name: 'Details', ...PANEL, gap: 32 }, [
        ...(text(p.details_heading)
          ? [
              n('BlocksGroup', { _name: 'Heading', gap: 16, mobileWidth: 'fill' }, [
                n('BlocksHeading', { text: text(p.details_heading), size: 'h2', look: 'cardName' }),
                n('BlocksDivider'),
              ]),
            ]
          : []),
        ...(facts.length
          ? [n('BlocksGroup', { _name: 'Facts', gap: 24, mobileWidth: 'fill' }, facts)]
          : []),
        ...(channels.length
          ? [n('BlocksGroup', { _name: 'Channels', gap: 12, mobileWidth: 'fill' }, channels)]
          : []),
        ...(profiles.length
          ? [
              n('BlocksGroup', { _name: 'Find us', gap: 12, mobileWidth: 'fill' }, [
                n('BlocksText', { body: para(word('social_heading', 'Find us')), look: 'caption' }),
                n('BlocksSocialIcons', { links: profiles, circles: true, square: true }),
              ]),
            ]
          : []),
      ]),
    ]),
  ])
}
