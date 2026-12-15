import type { ComponentConfig } from '@puckeditor/core'
import KitDropdown from '../components/blocks-kit/kit-dropdown'
import KitMarketPicker, {
  type KitMarketPickerProps,
  type StoreMarkets,
} from '../components/blocks-kit/kit-market-picker'
import KitMenuRow, { type KitMenuRowProps } from '../components/blocks-kit/kit-menu-row'
import { blocksHeaderContent } from '../data/blocks-header'
import { asSlot } from '../slot-types'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'

/** The countries the store sells to and the shopper's own; null where nothing can tell. */
export type MarketsLoader = () => Promise<StoreMarkets | null>

const hf = blocksHeaderContent.fields
const row = (props: Record<string, unknown>) => ({
  type: 'KitMenuRow',
  props: { label: '', icon: '', kind: 'link', link: '', line: false, ...props },
})

/** Kit blocks for the pieces around every page: the country picker and the menu button. */
export function blocksKitChrome(loadMarkets?: MarketsLoader | undefined): {
  KitMarketPicker: ComponentConfig
  KitDropdown: ComponentConfig
  KitMenuRow: ComponentConfig
} {
  return {
    KitMarketPicker: kitBlock(
      'KitMarketPicker',
      {
        opens: L(
          segments(kf.opensTo, [
            ['up', kf.opensUp],
            ['down', kf.opensDown],
          ]),
        ),
      },
      { opens: 'up' },
      (p) => <KitMarketPicker {...(p as unknown as KitMarketPickerProps)} />,
      {
        resolveData: async ({ props }) => ({
          props: { ...props, resolved: loadMarkets ? await loadMarkets().catch(() => null) : null },
          readOnly: { resolved: true },
        }),
      },
    ),

    KitDropdown: kitBlock(
      'KitDropdown',
      {
        content: C({
          type: 'slot',
          label: hf.blocks,
          allow: ['KitMenuRow', ...BLOCKS_IN_GROUPS],
        }),
        label: C(text(hf.label)),
        width: L(num(hf.width, 160, 480)),
        side: L(
          segments(hf.align, [
            ['left', hf.left],
            ['right', hf.right],
          ]),
        ),
      },
      {
        content: [
          row({ label: 'Account', icon: 'user', link: '/account' }),
          row({ label: 'Search', icon: 'search', link: '/search' }),
        ],
        label: blocksHeaderContent.menuButton,
        width: 264,
        side: 'right',
      },
      ({ id, content, label, width, side }) => {
        const Content = asSlot(content)
        return (
          <KitDropdown
            id={id as string}
            label={String(label || blocksHeaderContent.menuButton)}
            width={Number(width)}
            side={side === 'left' ? 'left' : 'right'}
          >
            <Content className="grid gap-0.5" minEmptyHeight={48} />
          </KitDropdown>
        )
      },
    ),

    KitMenuRow: kitBlock(
      'KitMenuRow',
      {
        kind: C({
          type: 'select',
          label: hf.kind,
          options: [
            { label: hf.kindLink, value: 'link' },
            { label: hf.kindWishlist, value: 'wishlist' },
            { label: hf.kindTheme, value: 'theme' },
          ],
        }),
        label: C({ ...text(hf.label), visibleIf: { field: 'kind', not: 'theme' } }),
        link: C({ ...text(hf.link), visibleIf: { field: 'kind', not: 'theme' } }),
        icon: C({ ...text(hf.icon), iconPicker: true, visibleIf: { field: 'kind', not: 'theme' } }),
        line: L(yesNo(hf.line)),
      },
      { kind: 'link', label: 'Link', link: '', icon: '', line: false },
      (p) => <KitMenuRow {...(p as unknown as KitMenuRowProps)} />,
    ),
  }
}
