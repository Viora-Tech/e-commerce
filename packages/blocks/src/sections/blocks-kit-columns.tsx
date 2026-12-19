import type { ComponentConfig } from '@puckeditor/core'
import KitColumns, { type KitColumnsProps } from '../components/blocks-kit/kit-columns'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { kf, kitBlock, L, num, segments, slotOf } from './blocks-kit-fields'
import { GROUP_DEFAULTS } from './blocks-theme-fields'

const cc = copy.columns

/** A new column: an empty Group as wide as its place. */
const column = () => ({
  type: 'BlocksGroup',
  props: { ...GROUP_DEFAULTS, content: [], width: 'fill', mobileWidth: 'fill' },
})

/** Columns (Figma frame 95): Groups side by side, "Column 1", "Column 2" in Layers. */
export function blocksKitColumns(): Record<'KitColumns', ComponentConfig> {
  return {
    KitColumns: kitBlock(
      'KitColumns',
      {
        content: { ...slotOf(['BlocksGroup']), addLabel: cc.add, itemLabel: cc.item },
        columns: L(num(cc.count, 2, 4)),
        ratio: L({
          ...segments(cc.ratio, [
            ['1:1', '1:1'],
            ['2:1', '2:1'],
            ['1:2', '1:2'],
            ['product', cc.product],
            ['filters', cc.filters],
            ['cart', cc.cart],
            ['picture', cc.picture],
            ['details', cc.details],
            ['words', cc.words],
          ]),
          visibleIf: { field: 'columns', is: 2 },
        }),
        gap: L(num(kf.gap, 0, 96)),
        phone: L(
          segments(cc.phone, [
            ['stack', cc.stack],
            ['scroll', cc.scroll],
          ]),
        ),
      },
      { content: [column(), column()], columns: 2, ratio: '1:1', gap: 24, phone: 'stack' },
      (p) => <KitColumns {...(p as unknown as KitColumnsProps)} />,
    ),
  }
}
