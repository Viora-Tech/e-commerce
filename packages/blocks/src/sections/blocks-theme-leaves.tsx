import type { ComponentConfig } from '@puckeditor/core'
import BlocksGrid from '../components/blocks-theme/blocks-grid'
import BlocksHeaderIcon, {
  type HeaderIconKind,
} from '../components/blocks-theme/blocks-header-icon'
import type { BlocksMenuLinks } from '../components/blocks-theme/blocks-menu'
import BlocksMenuDrawer from '../components/blocks-theme/blocks-menu-drawer'
import BlocksMobileMenu from '../components/blocks-theme/blocks-mobile-menu'
import BlocksSearchPanel from '../components/blocks-theme/blocks-search-panel'
import { blocksHeaderContent } from '../data/blocks-header'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import { asSlot } from '../slot-types'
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

const hf = blocksHeaderContent.fields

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
 * links typed into it (`source: 'own'`) or the store's policies (`source: 'policies'`). Sub-menus
 * are kept only for a block that shows them (`nested`): the rest of the page stays small.
 */
export const menuResolver =
  (
    load: BlocksMenuLoader | undefined,
    loadPolicies?: BlocksPoliciesLoader | undefined,
    nested: (props: Record<string, unknown>) => boolean = () => false,
  ) =>
  async ({ props }: { props: Record<string, unknown> }) => {
    const handle = typeof props.menu === 'string' ? props.menu.trim() : ''
    const fromStore = async () => {
      const menu = handle && load ? await load(handle) : null
      if (!menu || nested(props)) return menu
      return { ...menu, links: menu.links.map(({ label, href }) => ({ label, href })) }
    }
    const resolved: BlocksMenuLinks | null =
      props.source === 'own'
        ? ownLinks(props.links)
        : props.source === 'policies'
          ? ((await loadPolicies?.()) ?? null)
          : await fromStore()
    return { props: { ...props, resolved }, readOnly: { resolved: true } }
  }

/** Settings of the phone drawer that shows sub-menus as rows. */
const inRows = { field: 'rows', is: true }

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
        // Added later with no default: an icon saved before it draws the same.
        look: inSection(
          S.appearance,
          segments(hf.look, [
            ['plain', hf.plain],
            ['filled', hf.filled],
            ...(kind === 'cart' ? ([['trolley', hf.trolley]] as [string, string][]) : []),
          ]),
        ),
        ...leafLayout(false),
      },
    },
    { ...(kind === 'cart' ? { showCount: true } : {}), ...leafDefaults(false) },
    ({ puck, id, showCount, look }) => (
      <BlocksHeaderIcon
        id={id as string}
        kind={kind}
        count={cartCountOf(puck)}
        showCount={showCount !== false}
        filled={look === 'filled' || look === 'trolley'}
        trolley={look === 'trolley'}
      />
    ),
  )

/** A menu's links, or those under the item with this name. */
const linksUnder = (menu: BlocksMenuLinks | null | undefined, item: unknown) => {
  const links = menu?.links ?? []
  const name = typeof item === 'string' ? item.trim().toLowerCase() : ''
  return name ? (links.find((l) => l.label.toLowerCase() === name)?.links ?? []) : links
}

/** The search icon: a link to the search page, or a button that opens the search panel. */
const searchIcon = (load: BlocksMenuLoader | undefined) => {
  const inPanel = { field: 'opens', is: 'panel' }
  return block(
    'BlocksSearchIcon',
    {
      fields: {
        // Added later with no default: an icon saved before them opens the search page.
        opens: C(
          segments(hf.opens, [
            ['page', hf.searchPage],
            ['panel', hf.searchPanel],
          ]),
        ),
        placeholder: C({ type: 'text', label: hf.placeholder, visibleIf: inPanel }),
        popular: C({ type: 'text', label: hf.popular, visibleIf: inPanel }),
        menu: C({ type: 'text', label: hf.brandsMenu, menuPicker: true, visibleIf: inPanel }),
        menuItem: C({ type: 'text', label: hf.brandsItem, visibleIf: inPanel }),
        collection: C({
          type: 'text',
          label: hf.productsFrom,
          collectionPicker: 'pick',
          visibleIf: inPanel,
        }),
        ...leafLayout(false),
      },
    },
    leafDefaults(false),
    ({ id, opens, placeholder, popular, resolved, menuItem, collection }) =>
      opens === 'panel' ? (
        <BlocksSearchPanel
          id={id as string}
          placeholder={String(placeholder ?? '')}
          popular={String(popular ?? '')
            .split(',')
            .map((term) => term.trim())
            .filter(Boolean)}
          brands={linksUnder(resolved as BlocksMenuLinks | null | undefined, menuItem)}
          collection={String(collection ?? '')}
        />
      ) : (
        <BlocksHeaderIcon id={id as string} kind="search" />
      ),
    { resolveData: menuResolver(load, undefined, (p) => Boolean(p.menuItem)) },
  )
}

export function blocksExtraLeaves(options: Options): Record<string, ComponentConfig> {
  return {
    BlocksSearchIcon: searchIcon(options.loadMenu),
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
          tabletColumns: L({ type: 'number', label: f.tabletColumns, min: 1, max: 3 }),
          phoneGap: inSection(S.layout, px(f.phoneGap, 96)),
          lines: inSection(S.appearance, yesNo(sc.fields.gridLines)),
          dimOthers: inSection(S.appearance, yesNo(sc.fields.dimOthers)),
          firstWide: inSection(S.layout, yesNo(f.firstWide)),
        },
      },
      { content: [], columns: 3, phoneColumns: '1', gap: 24 },
      ({
        id,
        content,
        columns,
        phoneColumns,
        tabletColumns,
        gap,
        phoneGap,
        lines,
        dimOthers,
        firstWide,
      }) => (
        <BlocksGrid
          id={id as string}
          content={content}
          columns={columns as number}
          phoneColumns={Number(phoneColumns)}
          tabletColumns={tabletColumns as number | undefined}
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
          // Added later with no default: a phone menu saved before them draws the same.
          rows: C(yesNo(hf.nested)),
          account: C({ ...yesNo(hf.account), visibleIf: inRows }),
          upToTablet: inSection(S.layout, { ...yesNo(hf.upToTablet), visibleIf: inRows }),
          head: { ...slot, label: hf.drawerHead },
          foot: { ...slot, label: hf.drawerFoot },
          ...leafLayout(false),
        },
      },
      { menu: 'main-menu', ...leafDefaults(false) },
      ({ puck, id, resolved, rows, account, upToTablet, head, foot }) => {
        const menu = resolved as BlocksMenuLinks | null
        if (rows !== true)
          return <BlocksMobileMenu id={id as string} resolved={menu} editing={isEditing(puck)} />
        const Head = asSlot(head)
        const Foot = asSlot(foot)
        return (
          <BlocksMenuDrawer
            id={id as string}
            resolved={menu}
            editing={isEditing(puck)}
            account={account === true}
            upToTablet={upToTablet === true}
            head={<Head />}
            foot={typeof foot === 'function' ? <Foot /> : null}
          />
        )
      },
      { resolveData: menuResolver(options.loadMenu, undefined, (p) => p.rows === true) },
    ),
  }
}
