import type { ComponentConfig } from '@puckeditor/core'
import BlocksGrid from '../components/blocks-theme/blocks-grid'
import BlocksHeaderIcon, {
  type HeaderIconKind,
} from '../components/blocks-theme/blocks-header-icon'
import type { BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksMobileMenu from '../components/blocks-theme/blocks-mobile-menu'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import type { BlocksMenuLoader, BlocksPoliciesLoader } from './blocks-theme'
import {
  type BlocksThemeSection,
  block,
  C,
  f,
  inSection,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  type PuckProp,
  px,
  S,
  segments,
  slot,
  yesNo,
} from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'

/**
 * The Blocks theme's newer leaf blocks (header icons, phone menu …), kept beside
 * `./blocks-theme.tsx`, which holds the first ones and merges these in.
 */

type Options = { loadMenu?: BlocksMenuLoader | undefined }

/** The links typed into a Menu block itself; ones with no words or no address are left out. */
const ownLinks = (links: unknown): BlocksMenuLinks => ({
  title: '',
  links: (Array.isArray(links) ? (links as { label?: unknown; href?: unknown }[]) : [])
    .map((l) => ({ label: String(l?.label ?? '').trim(), href: String(l?.href ?? '').trim() }))
    .filter((l) => l.label && l.href),
})

/**
 * A Menu-like block's links, filled when the page is drawn: from the store menu it names, the
 * links typed into it (`source: 'own'`) or the store's policies (`source: 'policies'`).
 */
export const menuResolver =
  (load: BlocksMenuLoader | undefined, loadPolicies?: BlocksPoliciesLoader | undefined) =>
  async ({ props }: { props: Record<string, unknown> }) => {
    const handle = typeof props.menu === 'string' ? props.menu.trim() : ''
    const fromStore = async () => (handle && load ? load(handle) : null)
    const resolved: BlocksMenuLinks | null =
      props.source === 'own'
        ? ownLinks(props.links)
        : props.source === 'policies'
          ? ((await loadPolicies?.()) ?? null)
          : await fromStore()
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
    BlocksGrid: block(
      'BlocksGrid',
      {
        fields: {
          content: slot,
          columns: L({ type: 'number', label: sc.fields.columns, min: 1, max: 6 }),
          phoneColumns: L(
            segments(sc.fields.phoneColumns, [
              ['1', '1'],
              ['2', '2'],
            ]),
          ),
          gap: inSection(S.layout, px(sc.fields.gap, 96)),
          // Added later with no default: a grid saved before them draws the same.
          phoneGap: inSection(S.layout, px(f.phoneGap, 96)),
          lines: inSection(S.appearance, yesNo(sc.fields.gridLines)),
          dimOthers: inSection(S.appearance, yesNo(sc.fields.dimOthers)),
          firstWide: inSection(S.layout, yesNo(f.firstWide)),
        },
      },
      { content: [], columns: 3, phoneColumns: '1', gap: 24 },
      ({ id, content, columns, phoneColumns, gap, phoneGap, lines, dimOthers, firstWide }) => (
        <BlocksGrid
          id={id as string}
          content={content}
          columns={columns as number}
          phoneColumns={Number(phoneColumns)}
          gap={gap as number}
          phoneGap={phoneGap as number | undefined}
          lines={lines === true}
          dimOthers={dimOthers === true}
          firstWide={firstWide === true}
        />
      ),
    ),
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
