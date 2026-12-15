import type { ComponentConfig } from '@puckeditor/core'
import BlocksCopyright from '../components/blocks-theme/blocks-copyright'
import BlocksEmailSignup, {
  type BlocksEmailSignupProps,
} from '../components/blocks-theme/blocks-email-signup'
import BlocksLogo, { type BlocksBrand } from '../components/blocks-theme/blocks-logo'
import BlocksMenu, { type BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksPaymentIcons, {
  type BlocksPaymentIconsProps,
} from '../components/blocks-theme/blocks-payment-icons'
import BlocksSocialIcons, {
  type BlocksSocialIconsProps,
} from '../components/blocks-theme/blocks-social-icons'
import { blocksHeaderContent } from '../data/blocks-header'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { BlocksBrandLoader, BlocksMenuLoader, BlocksPoliciesLoader } from './blocks-theme'
import {
  block,
  C,
  choice,
  f,
  inSection,
  isEditing,
  leafDefaults,
  leafLayout,
  px,
  S,
  segments,
  yesNo,
} from './blocks-theme-fields'
import { menuResolver } from './blocks-theme-leaves'
import type { SectionMetadata } from './dynamic'
import { imageField } from './framed'
import { inlineText } from './inline-fields'

/**
 * SOURCE OF TRUTH KEYWORDS: Menu block, Logo block, Email signup, Copyright, Payment icons
 * WHAT:  The small blocks the pieces around every page are made of (header, footer, announcement
 *        bar, newsletter): the store's menus, logo, social profiles, signup and payment marks.
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

const hf = blocksHeaderContent.fields

type Options = {
  loadMenu?: BlocksMenuLoader | undefined
  loadBrand?: BlocksBrandLoader | undefined
  loadPolicies?: BlocksPoliciesLoader | undefined
}

/** The store's name and logo once per render (Logo and Copyright share it). */
const brandOf = (load: BlocksBrandLoader | undefined) => {
  let pending: Promise<BlocksBrand | null> | null = null
  return async () => {
    pending ??= load ? load().catch(() => null) : Promise.resolve(null)
    return pending
  }
}

export function blocksChromeLeaves(options: Options): Record<string, ComponentConfig> {
  const brand = brandOf(options.loadBrand)
  const withBrand = async ({ props }: { props: Record<string, unknown> }) => ({
    props: { ...props, resolved: await brand() },
    readOnly: { resolved: true },
  })
  return {
    BlocksMenu: block(
      'BlocksMenu',
      {
        fields: {
          menu: C({ type: 'text', label: f.menu, menuPicker: true }),
          heading: C(inlineText(f.heading)),
          layout: C(
            segments(sc.fields.menuLayout, [
              ['column', f.column],
              ['row', f.row],
            ]),
          ),
          hideOnPhone: C(yesNo(sc.fields.hideOnPhone)),
          // Added later with no default: a menu saved before them draws the same.
          source: C(
            segments(f.menuSource, [
              ['menu', f.menuStore],
              ['own', f.menuOwn],
              ['policies', f.menuPolicies],
            ]),
          ),
          links: C({
            type: 'array',
            label: f.menuOwn,
            visibleIf: { field: 'source', is: 'own' },
            getItemSummary: (l: { label?: string }) => l.label || f.link,
            defaultItemProps: { label: '', href: '' },
            arrayFields: {
              label: { type: 'text', label: f.label },
              href: { type: 'text', label: f.link },
            },
          }),
          panels: C({ ...yesNo(hf.panels), visibleIf: { field: 'layout', is: 'row' } }),
          preview: C({
            type: 'text',
            label: hf.previewCollection,
            collectionPicker: 'pick',
            visibleIf: { field: 'panels', is: true },
          }),
          capsHeading: inSection(S.layout, yesNo(f.capsHeading)),
          foldOnPhone: inSection(S.layout, yesNo(f.foldOnPhone)),
          smallLinks: inSection(S.layout, yesNo(f.smallLinks)),
          dots: inSection(S.layout, yesNo(f.dotsBetween)),
          ...leafLayout(false),
        },
      },
      { menu: '', heading: '', layout: 'column', hideOnPhone: false, ...leafDefaults(false) },
      ({ puck, id, heading, resolved, layout, hideOnPhone, ...p }) => (
        <BlocksMenu
          id={id as string}
          heading={heading as string}
          resolved={resolved as BlocksMenuLinks | null}
          editing={isEditing(puck)}
          layout={layout === 'row' ? 'row' : 'column'}
          hideOnPhone={hideOnPhone === true}
          capsHeading={p.capsHeading === true}
          foldOnPhone={p.foldOnPhone === true}
          smallLinks={p.smallLinks === true}
          dots={p.dots === true}
          panels={p.panels === true ? { collection: String(p.preview ?? '') } : undefined}
        />
      ),
      {
        resolveData: menuResolver(
          options.loadMenu,
          options.loadPolicies,
          (p) => p.layout === 'row' && p.panels === true,
        ),
      },
    ),

    BlocksLogo: block(
      'BlocksLogo',
      {
        fields: {
          image: C(imageField(f.image)),
          logoWidth: C(px(f.logoWidth, 400)),
          // Added later with no default: a logo saved before them draws the same.
          logoHeight: C(px(f.logoHeight, 200)),
          phoneWidth: C(px(f.logoPhoneWidth, 400)),
          darkImage: C(imageField(f.darkLogo)),
          ...leafLayout(false),
        },
      },
      { image: { url: '', alt: '' }, logoWidth: 140, ...leafDefaults(false) },
      ({ id, image, logoWidth, logoHeight, phoneWidth, darkImage, resolved }) => (
        <BlocksLogo
          id={id as string}
          image={image as { url: string; alt: string }}
          width={logoWidth as number}
          height={logoHeight as number | undefined}
          phoneWidth={phoneWidth as number | undefined}
          darkImage={darkImage as { url: string } | undefined}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksSocialIcons: block(
      'BlocksSocialIcons',
      {
        fields: {
          links: C({
            type: 'array',
            label: f.links,
            getItemSummary: (l: { platform?: string }) =>
              copy.socialNames[l.platform as keyof typeof copy.socialNames] ?? f.platform,
            defaultItemProps: { platform: 'instagram', url: '' },
            // A new link in Layers takes a platform not used yet, not a second Instagram.
            uniqueBy: 'platform',
            arrayFields: {
              platform: choice(f.platform, Object.entries(copy.socialNames)),
              url: { type: 'text', label: f.url },
            },
          }),
          circles: inSection(S.layout, yesNo(f.circles)),
          size: inSection(
            S.layout,
            segments(f.size, [
              ['small', f.small],
              ['medium', f.medium],
              ['large', f.large],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        links: [
          { platform: 'instagram', url: '' },
          { platform: 'youtube', url: '' },
          { platform: 'whatsapp', url: '' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksSocialIcons {...(p as unknown as BlocksSocialIconsProps)} />
      ),
    ),

    BlocksEmailSignup: block(
      'BlocksEmailSignup',
      {
        fields: {
          heading: C(inlineText(f.heading)),
          placeholder: C({ type: 'text', label: f.placeholder }),
          button: C(inlineText(f.button)),
          // Added later with no default: a signup saved before them draws the same.
          note: C({ type: 'text', label: f.signupNote }),
          topicsHeading: C({ type: 'text', label: f.topicsHeading }),
          topics: C({
            type: 'array',
            label: f.topics,
            getItemSummary: (t: { label?: string }) => t.label || f.label,
            defaultItemProps: { label: '', tag: '' },
            arrayFields: {
              label: { type: 'text', label: f.label },
              tag: { type: 'text', label: f.topicTag },
            },
          }),
          look: inSection(
            S.layout,
            segments(f.style, [
              ['plain', f.plain],
              ['pill', f.pillBox],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        heading: '',
        placeholder: copy.defaults.placeholder,
        button: copy.defaults.join,
        ...leafDefaults(false),
      },
      ({ puck, id, heading, placeholder, button, look, topics, topicsHeading, note }) => (
        <BlocksEmailSignup
          id={id as string}
          heading={heading as string}
          placeholder={placeholder as string}
          button={button as string}
          look={look as BlocksEmailSignupProps['look']}
          topics={topics as BlocksEmailSignupProps['topics']}
          topicsHeading={topicsHeading as string}
          note={note as string}
          action={(puck?.metadata as SectionMetadata | undefined)?.newsletterAction}
        />
      ),
    ),

    BlocksCopyright: block(
      'BlocksCopyright',
      { fields: { text: C({ type: 'text', label: f.copyright }), ...leafLayout(false) } },
      { text: copy.defaults.copyright, ...leafDefaults(false) },
      ({ id, text, resolved }) => (
        <BlocksCopyright
          id={id as string}
          text={text as string}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksPaymentIcons: block(
      'BlocksPaymentIcons',
      {
        fields: {
          methods: C({
            type: 'array',
            label: f.methods,
            getItemSummary: (m: { label?: string }) => m.label || f.method,
            defaultItemProps: { label: '' },
            arrayFields: { label: { type: 'text', label: f.method } },
          }),
          look: inSection(
            S.layout,
            segments(f.style, [
              ['pills', f.pills],
              ['cards', f.cards],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        methods: [
          { label: 'UPI' },
          { label: 'RuPay' },
          { label: 'Visa' },
          { label: 'Mastercard' },
          { label: 'COD' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksPaymentIcons {...(p as unknown as BlocksPaymentIconsProps)} />
      ),
    ),
  }
}
