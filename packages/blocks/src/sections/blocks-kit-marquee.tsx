import type { ComponentConfig } from '@puckeditor/core'
import KitMarquee, { type KitMarqueeProps } from '../components/blocks-kit/kit-marquee'
import { C, kf, kitBlock, L, num, segments, slotOf, yesNo } from './blocks-kit-fields'

/** The kit's Marquee: any blocks or groups in a row that keeps moving. */
export function blocksKitMarquee(): Record<'KitMarquee', ComponentConfig> {
  return {
    KitMarquee: kitBlock(
      'KitMarquee',
      {
        content: slotOf(),
        speed: C(num(kf.speed, 4, 240)),
        reverse: C(yesNo(kf.reverse)),
        pauseOnHover: C(yesNo(kf.pauseOnHover)),
        gap: L(num(kf.gap, 0, 96)),
        // Added later with no default: a marquee saved before them draws the same.
        softEdges: L(yesNo(kf.softEdges)),
        fadedEnds: L(yesNo(kf.fadedEnds)),
        followScroll: C(yesNo(kf.followScroll)),
        separator: L(
          segments(kf.separator, [
            ['none', kf.none],
            ['star', kf.star],
          ]),
        ),
      },
      { content: [], speed: 40, reverse: false, pauseOnHover: true, gap: 32 },
      (p) => <KitMarquee {...(p as unknown as KitMarqueeProps)} />,
    ),
  }
}
