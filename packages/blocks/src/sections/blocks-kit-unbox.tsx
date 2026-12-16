import type { ComponentConfig } from '@puckeditor/core'
import KitUnbox, { type KitUnboxProps } from '../components/blocks-kit/kit-unbox'
import KitUnboxBox, { type KitUnboxBoxProps } from '../components/blocks-kit/kit-unbox-box'
import { C, image, kf, kitBlock, L, num, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'

/** Unboxing (a film the page's scrolling plays) and the Gift box its products come out of. */
export function blocksKitUnbox() {
  return {
    KitUnbox: kitBlock(
      'KitUnbox',
      {
        content: C({
          type: 'slot',
          label: kf.content,
          allow: ['KitUnboxBox', ...BLOCKS_IN_GROUPS],
        }),
        length: L({ ...num(kf.unboxLength, 1, 5), step: 0.1 }),
      },
      { content: [], length: 2.2 },
      (p) => <KitUnbox {...(p as unknown as KitUnboxProps)} />,
    ),
    KitUnboxBox: kitBlock(
      'KitUnboxBox',
      {
        content: C({ type: 'slot', label: kf.content, allow: ['BlocksProductGrid'] }),
        mark: C(image(kf.unboxMark)),
        ribbon: C(yesNo(kf.unboxRibbon)),
        tag: C(text(kf.unboxTag)),
        // Added later with no default: a box saved before it keeps the section's colours.
        grey: C(yesNo(kf.unboxGrey)),
      },
      { content: [], mark: { url: '', alt: '' }, ribbon: true, tag: '' },
      (p) => <KitUnboxBox {...(p as unknown as KitUnboxBoxProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
