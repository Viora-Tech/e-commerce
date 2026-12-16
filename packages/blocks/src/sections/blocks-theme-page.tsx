import type { ComponentConfig } from '@puckeditor/core'
import BlocksDismiss from '../components/blocks-theme/blocks-dismiss'
import { HEADER_FLOAT } from '../components/blocks-theme/blocks-header-float-styles'
import BlocksHeaderState from '../components/blocks-theme/blocks-header-state'
import { HEADER_CREST } from '../components/blocks-theme/blocks-header-styles'
import BlocksHeroBackdrop, {
  type BlocksHeroBackdropProps,
  hasHeroMedia,
} from '../components/blocks-theme/blocks-hero-backdrop'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksHeaderContent } from '../data/blocks-header'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import {
  type BlocksThemeSection,
  block,
  C,
  inSection,
  isEditing,
  type PuckProp,
  S,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  yesNo,
} from './blocks-theme-fields'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme page sections, announcement bar
 * WHAT:  The Blocks theme's page sections beside the Footer: each one a "section is a Group"
 *        wrapper (`sectionGroupShape` + `BlocksSectionFrame`) holding nested groups and small
 *        blocks, so Layers mirrors the page and every piece follows the Blocks tokens. A new
 *        section starts with finished-looking content built from the blocks' own defaults.
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

export type Configs = Record<string, ComponentConfig>
type Child = { type: string; props: Record<string, unknown> }

/** A child block for a section's starting content: the block's own defaults, then `props`. */
export const nodeOf =
  (leaves: Configs) =>
  (type: BlocksThemeSection, props: Record<string, unknown> = {}): Child => ({
    type,
    props: { ...(leaves[type]?.defaultProps as Record<string, unknown> | undefined), ...props },
  })

export type FrameRender = (
  p: Record<string, unknown> & { puck?: PuckProp },
) => BlocksSectionFrameProps

/** A section config: its shape, its defaults (over a page-width column) and how it frames. */
export const section = (
  type: BlocksThemeSection,
  shape: ReturnType<typeof sectionGroupShape>,
  defaults: Record<string, unknown>,
  frame: FrameRender,
) =>
  block(
    type,
    { ...shape, padding: false },
    { ...SECTION_GROUP_DEFAULTS, ...defaults },
    (p) => <BlocksSectionFrame {...frame(p)} />,
    {},
    true,
  )

const HERO_HEIGHT = { small: 'min-h-[24rem]', medium: 'min-h-[32rem]', large: 'min-h-[40rem]' }

/** The Blocks theme's page sections, built over the leaf blocks (`leaves`) they start with. */
export function blocksPageSections(leaves: Configs): Configs {
  const node = nodeOf(leaves)
  return {
    BlocksAnnouncementBar: section(
      'BlocksAnnouncementBar',
      sectionGroupShape({
        animation: false,
        content: {
          href: C({ type: 'text', label: sc.fields.sectionLink }),
          dismissible: C(yesNo(sc.fields.dismissible)),
        },
      }),
      {
        content: [node('BlocksText', { body: sc.defaults.announcement })],
        direction: 'row',
        stackOnPhone: false,
        align: 'center',
        justify: 'center',
        gap: 16,
        paddingTop: 10,
        paddingBottom: 10,
        href: '',
        dismissible: false,
      },
      ({ puck, href, dismissible, ...p }) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'aside',
        slot: 'announcement-bar',
        tone: 'inverse',
        href: href as string,
        className: 'text-center [&_p]:text-sm',
        data: dismissible ? { 'data-dismissible': '' } : undefined,
        trailing: dismissible ? (
          <BlocksDismiss sectionId={String(p.id ?? '')} editing={isEditing(puck)} />
        ) : null,
      }),
    ),

    BlocksHeader: section(
      'BlocksHeader',
      sectionGroupShape({
        animation: false,
        content: {
          sticky: C(yesNo(sc.fields.sticky)),
          divider: C(yesNo(sc.fields.divider)),
          // Added later with no default: a header saved before them draws the same.
          crest: C(yesNo(blocksHeaderContent.fields.crest)),
          float: C(yesNo(blocksHeaderContent.fields.float)),
        },
      }),
      {
        content: [
          node('BlocksMobileMenu'),
          node('BlocksLogo', { alignment: 'center' }),
          node('BlocksMenu', { menu: 'main-menu', layout: 'row', hideOnPhone: true }),
          node('BlocksGroup', {
            direction: 'row',
            stackOnPhone: false,
            align: 'center',
            gap: 4,
            content: [node('BlocksSearchIcon'), node('BlocksAccountIcon'), node('BlocksCartIcon')],
          }),
        ],
        direction: 'row',
        stackOnPhone: false,
        align: 'center',
        justify: 'between',
        gap: 24,
        paddingTop: 12,
        paddingBottom: 12,
        sticky: true,
        divider: true,
      },
      ({ sticky, divider, crest, float, ...p }) => ({
        ...(p as unknown as BlocksSectionFrameProps),
        as: 'header',
        slot: 'blocks-header',
        className: [
          sticky !== false ? 'sticky top-0 z-40' : '',
          divider !== false && !crest && !float
            ? 'border-0 border-b border-solid border-(--border)'
            : '',
          float ? HEADER_FLOAT : crest ? HEADER_CREST : '',
        ].join(' '),
        data: float ? { 'data-float': '' } : undefined,
        trailing: crest || float ? <BlocksHeaderState lip={crest === true && !float} /> : null,
      }),
    ),

    BlocksHero: section(
      'BlocksHero',
      sectionGroupShape({
        background: 'main',
        content: {
          backgroundVideo: C({ type: 'text', label: sc.fields.backgroundVideo, video: 'file' }),
        },
        size: {
          height: inSection(
            S.size,
            segments(sc.fields.height, [
              ['small', sc.fields.small],
              ['medium', sc.fields.medium],
              ['large', sc.fields.large],
            ]),
          ),
        },
      }),
      {
        content: [
          node('BlocksGroup', {
            align: 'center',
            gap: 20,
            content: [
              node('BlocksHeading', {
                text: sc.defaults.heroHeading,
                size: 'h1',
                alignment: 'center',
              }),
              node('BlocksText', {
                body: sc.defaults.heroText,
                alignment: 'center',
                maxWidth: 'narrow',
              }),
              node('BlocksGroup', {
                direction: 'row',
                stackOnPhone: false,
                wrap: true,
                justify: 'center',
                align: 'center',
                gap: 12,
                content: [
                  node('BlocksButton', { label: sc.defaults.shopAll }),
                  node('BlocksButton', {
                    label: sc.defaults.learnMore,
                    href: '/pages/about',
                    variant: 'outline',
                  }),
                ],
              }),
            ],
          }),
        ],
        align: 'center',
        justify: 'center',
        paddingTop: 96,
        paddingBottom: 96,
        backgroundImage: { url: '', alt: '' },
        backgroundVideo: '',
        overlay: 40,
        height: 'medium',
      },
      ({ backgroundImage, backgroundVideo, overlay, height, ...p }) => {
        const media: BlocksHeroBackdropProps = {
          image: backgroundImage as BlocksHeroBackdropProps['image'],
          video: backgroundVideo as string,
          overlay: overlay as number,
        }
        const tall = HERO_HEIGHT[height as keyof typeof HERO_HEIGHT] ?? HERO_HEIGHT.medium
        return {
          ...(p as unknown as BlocksSectionFrameProps),
          slot: 'blocks-hero',
          tone: hasHeroMedia(media) ? 'media' : 'base',
          muted: !hasHeroMedia(media),
          className: `flex flex-col justify-center overflow-hidden ${tall}`,
          backdrop: <BlocksHeroBackdrop {...media} />,
        }
      },
    ),
  }
}
