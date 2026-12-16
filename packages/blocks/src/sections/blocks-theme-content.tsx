import { HIDE_EMPTY } from '../components/blocks-theme/blocks-commerce-styles'
import type { BlocksSectionFrameProps } from '../components/blocks-theme/blocks-section-frame'
import BlocksSlide, { type SlideHeight } from '../components/blocks-theme/blocks-slide'
import BlocksSlideFilm, {
  type BlocksSlideFilmProps,
} from '../components/blocks-theme/blocks-slide-film'
import { blocksContentCopy as cc } from '../data/blocks-theme-content'
import {
  block,
  C,
  inSection,
  isEditing,
  px,
  S,
  sectionGroupShape,
  segments,
  slot,
  yesNo,
} from './blocks-theme-fields'
import { type Configs, nodeOf, section } from './blocks-theme-page'
import { imageField } from './framed'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme content sections, slideshow, testimonials, FAQ, contact
 * WHAT:  The Blocks theme's content and marketing sections, each a "section is a Group" holding
 *        groups and blocks, built from what already exists rather than new widgets: Slideshow (the
 *        kit Carousel of Slide groups), Logo list (a Grid of Images), Testimonials (a Grid of quote
 *        groups with the kit Rating), FAQ (the kit Accordion), Rich text, Video (the kit Video),
 *        Multirow (rows of picture and words, alternating), Related products and Recently viewed
 *        (the Product grid's sources), Sale banner (the kit Countdown) and Contact form (the kit
 *        Form, which posts to the store's Forms app).
 * WHERE: `./blocks-theme.tsx` merges these in. Kit configs come in `leaves` (the theme passes
 *        every Blocks and kit block) so the starting content uses their own defaults.
 */

const HEIGHTS: [string, string][] = [
  ['small', cc.fields.small],
  ['medium', cc.fields.medium],
  ['large', cc.fields.large],
]

/** A setting that only the film look has. */
const filmOnly = (field: object) => ({ ...field, visibleIf: { field: 'look', is: 'film' } })

/** The Slide block: a group with its own picture behind its blocks. */
function slideLeaf(): Configs {
  return {
    BlocksSlide: block(
      'BlocksSlide',
      {
        fields: {
          content: slot,
          image: C(imageField(cc.fields.image)),
          look: C(
            segments(cc.fields.look, [
              ['panel', cc.fields.panel],
              ['film', cc.fields.film],
            ]),
          ),
          video: filmOnly(C({ type: 'text', label: cc.fields.video, video: 'file' })),
          mobileVideo: filmOnly(C({ type: 'text', label: cc.fields.mobileVideo, video: 'file' })),
          showPoster: filmOnly(C(yesNo(cc.fields.showPoster))),
          // Added later with no default: a slide saved before them draws the same.
          posterLater: {
            ...C(yesNo(cc.fields.posterLater)),
            visibleIf: { field: 'showPoster', is: true },
          },
          whole: filmOnly(C(yesNo(cc.fields.whole))),
          toEnd: filmOnly(C(yesNo(cc.fields.toEnd))),
          hiddenTitle: filmOnly(C({ type: 'text', label: cc.fields.hiddenTitle })),
          align: filmOnly(
            inSection(
              S.layout,
              segments(cc.fields.align, [
                ['left', cc.fields.left],
                ['center', cc.fields.center],
                ['right', cc.fields.right],
              ]),
            ),
          ),
          pinLast: filmOnly(inSection(S.layout, yesNo(cc.fields.pinLast))),
          overlay: inSection(S.appearance, px(cc.fields.overlay, 90)),
          height: {
            ...inSection(S.size, segments(cc.fields.height, HEIGHTS)),
            visibleIf: { field: 'look', is: 'panel' },
          },
        },
      },
      {
        content: [],
        image: { url: '', alt: '' },
        look: 'panel',
        video: '',
        mobileVideo: '',
        showPoster: false,
        hiddenTitle: '',
        align: 'left',
        pinLast: false,
        overlay: 40,
        height: 'medium',
      },
      ({ puck, id, content, image, overlay, height, look, ...film }) =>
        look === 'film' ? (
          <BlocksSlideFilm
            {...(film as Omit<BlocksSlideFilmProps, 'content'>)}
            id={id as string}
            content={content}
            image={image as { url: string; alt: string }}
            overlay={overlay as number}
            editing={isEditing(puck)}
          />
        ) : (
          <BlocksSlide
            id={id as string}
            content={content}
            image={image as { url: string; alt: string }}
            overlay={overlay as number}
            height={height as SlideHeight}
          />
        ),
    ),
  }
}

/** A plain section: its frame with the given element slot name. */
const framed = (name: string) => (p: Record<string, unknown>) => ({
  ...(p as unknown as BlocksSectionFrameProps),
  as: 'section' as const,
  slot: name,
})

export function blocksContentSections(leaves: Configs): Configs {
  const own = slideLeaf()
  const all = { ...leaves, ...own }
  const node = nodeOf(all)
  const kit = (type: string, props: Record<string, unknown> = {}) => ({
    type,
    props: { ...(all[type]?.defaultProps as Record<string, unknown> | undefined), ...props },
  })
  const heading = (text: string, alignment = 'center') =>
    node('BlocksHeading', { text, size: 'h2', alignment })
  const page = { paddingTop: 64, paddingBottom: 64 }
  return {
    ...own,
    BlocksSlideshow: section(
      'BlocksSlideshow',
      sectionGroupShape(),
      {
        ...page,
        paddingTop: 24,
        paddingBottom: 24,
        content: [
          kit('KitCarousel', {
            perView: 1,
            perViewPhone: 1,
            gap: 0,
            autoplay: true,
            interval: 6,
            arrows: true,
            dots: true,
            content: cc.slides.map((s) =>
              node('BlocksSlide', {
                content: [
                  node('BlocksHeading', { text: s.heading, size: 'h1', alignment: 'center' }),
                  node('BlocksText', { body: s.text, alignment: 'center', maxWidth: 'narrow' }),
                  node('BlocksButton', { label: s.button }),
                ],
              }),
            ),
          }),
        ],
      },
      framed('blocks-slideshow'),
    ),
    BlocksLogoList: section(
      'BlocksLogoList',
      sectionGroupShape(),
      {
        ...page,
        paddingTop: 48,
        paddingBottom: 48,
        align: 'center',
        gap: 32,
        content: [
          node('BlocksHeading', { text: cc.logos.heading, size: 'h4', alignment: 'center' }),
          node('BlocksGrid', {
            columns: 6,
            phoneColumns: '2',
            gap: 32,
            content: [1, 2, 3, 4, 5, 6].map((n) =>
              node('BlocksImage', {
                image: { url: '', alt: cc.logos.alt(n) },
                ratio: 'landscape',
                fit: 'contain',
                radius: 'none',
              }),
            ),
          }),
        ],
      },
      framed('blocks-logo-list'),
    ),
    BlocksTestimonials: section(
      'BlocksTestimonials',
      sectionGroupShape(),
      {
        ...page,
        align: 'center',
        gap: 40,
        content: [
          heading(cc.testimonials.heading),
          node('BlocksGrid', {
            columns: 3,
            phoneColumns: '1',
            gap: 24,
            content: cc.testimonials.items.map((t) =>
              node('BlocksGroup', {
                gap: 12,
                borderStyle: 'solid',
                padding: { top: 24, bottom: 24, left: 24, right: 24 },
                content: [
                  kit('KitRating', { source: 'fixed', rating: 5, count: 0, showCount: false }),
                  node('BlocksText', { body: t.quote, tone: 'full' }),
                  node('BlocksText', { body: `<p>${t.name}</p>`, preset: 'p' }),
                ],
              }),
            ),
          }),
        ],
      },
      framed('blocks-testimonials'),
    ),
    BlocksFaq: section(
      'BlocksFaq',
      sectionGroupShape(),
      {
        ...page,
        align: 'center',
        gap: 32,
        content: [
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            maxWidth: 760,
            gap: 24,
            content: [
              heading(cc.faq.heading),
              kit('KitAccordion', {
                content: cc.faq.items.map((f) =>
                  kit('KitAccordionItem', {
                    title: f.q,
                    open: false,
                    content: [node('BlocksText', { body: f.a })],
                  }),
                ),
              }),
            ],
          }),
        ],
      },
      framed('blocks-faq'),
    ),
    BlocksRichText: section(
      'BlocksRichText',
      sectionGroupShape(),
      {
        ...page,
        align: 'center',
        content: [
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            maxWidth: 720,
            align: 'center',
            gap: 16,
            content: [
              heading(cc.richText.heading),
              node('BlocksText', { body: cc.richText.text, alignment: 'center' }),
              node('BlocksButton', {
                label: cc.richText.button,
                href: '/pages/about',
                variant: 'outline',
              }),
            ],
          }),
        ],
      },
      framed('blocks-rich-text'),
    ),
    BlocksVideo: section(
      'BlocksVideo',
      sectionGroupShape(),
      {
        ...page,
        align: 'center',
        gap: 32,
        content: [heading(cc.video.heading), kit('KitVideo', { controls: true, autoplay: false })],
      },
      framed('blocks-video'),
    ),
    BlocksMultirow: section(
      'BlocksMultirow',
      sectionGroupShape(),
      {
        ...page,
        gap: 64,
        content: cc.multirow.rows.map((r, i) => {
          const picture = node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            content: [
              node('BlocksImage', { image: { url: '', alt: cc.multirow.alt }, ratio: 'landscape' }),
            ],
          })
          const words = node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            align: 'start',
            gap: 16,
            content: [
              node('BlocksHeading', { text: r.heading, size: 'h2' }),
              node('BlocksText', { body: r.text }),
              node('BlocksButton', { label: r.button, variant: 'outline' }),
            ],
          })
          // Rows take turns: picture left, then right (a phone keeps the picture on top).
          return node('BlocksGroup', {
            direction: 'row',
            align: 'center',
            gap: 48,
            content: i % 2 === 0 ? [picture, words] : [words, picture],
          })
        }),
      },
      framed('blocks-multirow'),
    ),
    BlocksRelatedProducts: section(
      'BlocksRelatedProducts',
      // Added later with no default: a section saved before it keeps its heading.
      sectionGroupShape({ content: { hideEmpty: C(yesNo(cc.fields.hideEmpty)) } }),
      {
        ...page,
        gap: 32,
        content: [
          node('BlocksHeading', { text: cc.related.heading, size: 'h2' }),
          node('BlocksProductGrid', { source: 'related', limit: 4 }),
        ],
      },
      (p) => ({
        ...framed('blocks-related-products')(p),
        ...(p.hideEmpty === true ? { className: HIDE_EMPTY } : {}),
      }),
    ),
    BlocksRecentlyViewed: section(
      'BlocksRecentlyViewed',
      sectionGroupShape(),
      {
        ...page,
        gap: 32,
        content: [
          node('BlocksHeading', { text: cc.recent.heading, size: 'h2' }),
          node('BlocksProductGrid', { source: 'recent', limit: 4 }),
        ],
      },
      framed('blocks-recently-viewed'),
    ),
    BlocksSaleBanner: section(
      'BlocksSaleBanner',
      sectionGroupShape(),
      {
        ...page,
        paddingTop: 56,
        paddingBottom: 56,
        align: 'center',
        gap: 20,
        content: [
          heading(cc.sale.heading),
          node('BlocksText', { body: cc.sale.text, alignment: 'center' }),
          kit('KitCountdown', { mode: 'deadline', look: 'boxes', before: '', after: '' }),
          node('BlocksButton', { label: cc.sale.button, href: '/collections/all' }),
        ],
      },
      (p) => ({ ...framed('blocks-sale-banner')(p), tone: 'inverse' }),
    ),
    BlocksContactForm: section(
      'BlocksContactForm',
      sectionGroupShape(),
      {
        ...page,
        align: 'center',
        content: [
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            maxWidth: 560,
            gap: 16,
            content: [
              heading(cc.contact.heading, 'left'),
              node('BlocksText', { body: cc.contact.text }),
              kit('KitForm', {
                button: cc.contact.send,
                content: [
                  kit('KitFormField', { label: cc.contact.name, kind: 'name', required: true }),
                  kit('KitFormField', { label: cc.contact.email, kind: 'email', required: true }),
                  kit('KitFormField', {
                    label: cc.contact.message,
                    kind: 'message',
                    input: 'textarea',
                    required: true,
                  }),
                ],
              }),
            ],
          }),
        ],
      },
      framed('blocks-contact-form'),
    ),
  }
}
