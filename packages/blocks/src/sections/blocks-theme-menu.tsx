import type { ComponentConfig } from '@puckeditor/core'
import BlocksLogo, { type BlocksBrand } from '../components/blocks-theme/blocks-logo'
import BlocksMenu, { type BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import { blocksHeaderContent } from '../data/blocks-header'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { ChromeOptions, WithBrand } from './blocks-theme-chrome'
import {
  block,
  C,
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
import { imageField } from './framed'
import { inlineText } from './inline-fields'

const hf = blocksHeaderContent.fields

/** The store's menus and its logo: what a header is made of. */
export function blocksMenuLeaves(
  options: ChromeOptions,
  withBrand: WithBrand,
): Record<'BlocksMenu' | 'BlocksLogo', ComponentConfig> {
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
          bright: inSection(S.layout, yesNo(f.brightMenu)),
          tallLinks: inSection(S.layout, yesNo(f.tallLinks)),
          noCookieLink: C({
            ...yesNo(f.noCookieLink),
            visibleIf: { field: 'source', is: 'policies' },
          }),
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
          bright={p.bright === true}
          tallLinks={p.tallLinks === true}
          noCookieLink={p.noCookieLink === true}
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
  }
}
