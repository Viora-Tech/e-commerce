import type { ComponentConfig } from '@puckeditor/core'
import KitMarketPicker, {
  type KitMarketPickerProps,
  type StoreMarkets,
} from '../components/blocks-kit/kit-market-picker'
import { kf, kitBlock, L, segments } from './blocks-kit-fields'

/** The countries the store sells to and the shopper's own; null where nothing can tell. */
export type MarketsLoader = () => Promise<StoreMarkets | null>

/** Kit blocks for the pieces around every page: the country picker. */
export function blocksKitChrome(loadMarkets?: MarketsLoader | undefined): {
  KitMarketPicker: ComponentConfig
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
  }
}
