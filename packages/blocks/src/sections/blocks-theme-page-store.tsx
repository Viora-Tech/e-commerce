import type { BlocksSectionFrameProps } from '../components/blocks-theme/blocks-section-frame'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import { inSection, S, sectionGroupShape, segments, yesNo } from './blocks-theme-fields'
import { type Configs, nodeOf, section } from './blocks-theme-page'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme store sections, featured products
 * WHAT:  The Blocks theme's page sections that show the store's catalogue (Featured products, Collection list …),
 *        each a "section is a Group" wrapper like the hero (`./blocks-theme-page.tsx`) that starts
 *        with finished content built from the store blocks (`./blocks-theme-commerce.tsx`).
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

/** The heading row a catalogue section starts with: the heading, then a "View all" link. */
const headingRow = (node: ReturnType<typeof nodeOf>, heading: string, href: string) =>
  node('BlocksGroup', {
    direction: 'row',
    justify: 'between',
    align: 'end',
    wrap: true,
    stackOnPhone: false,
    gap: 16,
    content: [
      node('BlocksHeading', { text: heading, size: 'h2' }),
      node('BlocksButton', { label: sc.defaults.viewAll, href, variant: 'link' }),
    ],
  })

export function blocksStoreSections(leaves: Configs): Configs {
  const node = nodeOf(leaves)
  return {
    BlocksFeaturedProducts: section(
      'BlocksFeaturedProducts',
      sectionGroupShape(),
      {
        content: [
          headingRow(node, sc.defaults.featuredHeading, '/collections/all'),
          node('BlocksProductGrid'),
        ],
        gap: 32,
        paddingTop: 64,
        paddingBottom: 64,
      },
      (p) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'section',
        slot: 'blocks-featured-products',
      }),
    ),
    BlocksCollectionList: section(
      'BlocksCollectionList',
      sectionGroupShape(),
      {
        content: [
          headingRow(node, sc.defaults.collectionHeading, '/collections'),
          node('BlocksGrid', {
            columns: 3,
            phoneColumns: '2',
            gap: 24,
            // The store's first three collections until the merchant picks others.
            content: [1, 2, 3].map((fallback) => node('BlocksCollectionCard', { fallback })),
          }),
        ],
        gap: 32,
        paddingTop: 64,
        paddingBottom: 64,
      },
      (p) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'section',
        slot: 'blocks-collection-list',
      }),
    ),
    BlocksImageWithText: section(
      'BlocksImageWithText',
      sectionGroupShape({
        content: {
          imageSide: inSection(
            S.layout,
            segments(sc.fields.imageSide, [
              ['left', sc.fields.pictureLeft],
              ['right', sc.fields.pictureRight],
            ]),
          ),
          // Added later with no default: a section saved before them draws the same.
          split: inSection(
            S.layout,
            segments(sc.fields.split, [
              ['40', '40%'],
              ['50', '50%'],
              ['60', '60%'],
            ]),
          ),
          pictureHeight: inSection(
            S.layout,
            segments(sc.fields.pictureHeight, [
              ['fit', sc.fields.pictureFit],
              ['small', 'S'],
              ['medium', 'M'],
              ['large', 'L'],
            ]),
          ),
          pictureFirst: inSection(S.layout, { ...yesNo(sc.fields.pictureFirst), unset: true }),
        },
      }),
      {
        imageSide: 'left',
        direction: 'row',
        align: 'center',
        gap: 48,
        paddingTop: 64,
        paddingBottom: 64,
        content: [
          // Two halves that share the row equally; on a phone the picture comes first.
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            content: [
              node('BlocksImage', {
                image: { url: '', alt: sc.defaults.storyAlt },
                ratio: 'landscape',
              }),
            ],
          }),
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            align: 'start',
            gap: 16,
            content: [
              node('BlocksHeading', { text: sc.defaults.storyHeading, size: 'h2' }),
              node('BlocksText', { body: sc.defaults.storyText }),
              node('BlocksButton', { label: sc.defaults.shopAll, href: '/collections/all' }),
            ],
          }),
        ],
      },
      (p) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        reverse: p.imageSide === 'right',
        as: 'section',
        slot: 'blocks-image-with-text',
      }),
    ),
    BlocksFeatures: section(
      'BlocksFeatures',
      sectionGroupShape(),
      {
        align: 'center',
        gap: 40,
        paddingTop: 64,
        paddingBottom: 64,
        content: [
          node('BlocksHeading', {
            text: sc.defaults.featuresHeading,
            size: 'h2',
            alignment: 'center',
          }),
          node('BlocksGrid', {
            columns: 3,
            phoneColumns: '1',
            gap: 32,
            // One column per point: an icon, a short heading and a line of text.
            content: sc.defaults.features.map((point) =>
              node('BlocksGroup', {
                align: 'start',
                gap: 12,
                content: [
                  node('BlocksIcon', { icon: point.icon, size: 'medium' }),
                  node('BlocksHeading', { text: point.heading, size: 'h4' }),
                  node('BlocksText', { body: point.text }),
                ],
              }),
            ),
          }),
        ],
      },
      (p) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'section',
        slot: 'blocks-features',
      }),
    ),
    BlocksNewsletter: section(
      'BlocksNewsletter',
      sectionGroupShape(),
      {
        align: 'center',
        paddingTop: 64,
        paddingBottom: 64,
        content: [
          // A narrow centred column: heading, a line on what they get, then the signup form.
          node('BlocksGroup', {
            width: 'fill',
            mobileWidth: 'fill',
            maxWidth: 560,
            align: 'center',
            gap: 16,
            content: [
              node('BlocksHeading', {
                text: sc.defaults.newsletterHeading,
                size: 'h2',
                alignment: 'center',
              }),
              node('BlocksText', { body: sc.defaults.newsletterText, alignment: 'center' }),
              node('BlocksEmailSignup', { width: 'fill' }),
            ],
          }),
        ],
      },
      (p) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'section',
        slot: 'blocks-newsletter',
      }),
    ),
  }
}
