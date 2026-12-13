import type { ComponentConfig } from '@puckeditor/core'
import BlocksHeaderIcon, {
  type HeaderIconKind,
} from '../components/blocks-theme/blocks-header-icon'
import type { BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksMobileMenu from '../components/blocks-theme/blocks-mobile-menu'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { BlocksMenuLoader } from './blocks-theme'
import {
  type BlocksThemeSection,
  block,
  C,
  f,
  isEditing,
  leafDefaults,
  leafLayout,
  type PuckProp,
  yesNo,
} from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'

/**
 * The Blocks theme's newer leaf blocks (header icons, phone menu …), kept beside
 * `./blocks-theme.tsx`, which holds the first ones and merges these in.
 */

type Options = { loadMenu?: BlocksMenuLoader | undefined }

/** A Menu-like block's links, filled from the store menu it names when the page is drawn. */
export const menuResolver =
  (load: BlocksMenuLoader | undefined) =>
  async ({ props }: { props: Record<string, unknown> }) => {
    const handle = typeof props.menu === 'string' ? props.menu.trim() : ''
    const resolved: BlocksMenuLinks | null = handle && load ? await load(handle) : null
    return { props: { ...props, resolved }, readOnly: { resolved: true } }
  }

/** The cart count the storefront hands the header group (`appBlockContext.cartCount`). */
const cartCountOf = (puck: PuckProp | undefined): number => {
  const count = (puck?.metadata as SectionMetadata | undefined)?.appBlockContext?.cartCount
  return typeof count === 'number' && Number.isFinite(count) ? count : 0
}

const iconBlock = (type: BlocksThemeSection, kind: HeaderIconKind) =>
  block(
    type,
    {
      fields: {
        ...(kind === 'cart' ? { showCount: C(yesNo(sc.fields.showCount)) } : {}),
        ...leafLayout(false),
      },
    },
    { ...(kind === 'cart' ? { showCount: true } : {}), ...leafDefaults(false) },
    ({ puck, id, showCount }) => (
      <BlocksHeaderIcon
        id={id as string}
        kind={kind}
        count={cartCountOf(puck)}
        showCount={showCount !== false}
      />
    ),
  )

export function blocksExtraLeaves(options: Options): Record<string, ComponentConfig> {
  return {
    BlocksSearchIcon: iconBlock('BlocksSearchIcon', 'search'),
    BlocksAccountIcon: iconBlock('BlocksAccountIcon', 'account'),
    BlocksCartIcon: iconBlock('BlocksCartIcon', 'cart'),
    BlocksMobileMenu: block(
      'BlocksMobileMenu',
      {
        fields: {
          menu: C({ type: 'text', label: f.menu, menuPicker: true }),
          ...leafLayout(false),
        },
      },
      { menu: 'main-menu', ...leafDefaults(false) },
      ({ puck, id, resolved }) => (
        <BlocksMobileMenu
          id={id as string}
          resolved={resolved as BlocksMenuLinks | null}
          editing={isEditing(puck)}
        />
      ),
      { resolveData: menuResolver(options.loadMenu) },
    ),
  }
}
