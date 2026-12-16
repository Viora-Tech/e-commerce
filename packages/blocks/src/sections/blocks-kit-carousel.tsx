import type { ComponentConfig } from '@puckeditor/core'
import KitCarousel, { type KitCarouselProps } from '../components/blocks-kit/kit-carousel'
import KitSlideNumber from '../components/blocks-kit/kit-slide-number'
import { C, kf, kitBlock, L, num, segments, slotOf, text, yesNo } from './blocks-kit-fields'

/** The kit's Carousel (any blocks or groups, side by side) and the "01 / 04" inside it. */
export function blocksKitCarousel(): Record<'KitCarousel' | 'KitSlideNumber', ComponentConfig> {
  return {
    KitCarousel: kitBlock(
      'KitCarousel',
      {
        content: slotOf(),
        perView: L(num(kf.perView, 1, 6)),
        perViewPhone: L(num(kf.perViewPhone, 1, 3)),
        gap: L(num(kf.gap, 0, 96)),
        autoplay: C(yesNo(kf.autoplay)),
        interval: C({ ...num(kf.interval, 2, 30), visibleIf: { field: 'autoplay', is: true } }),
        arrows: L(yesNo(kf.arrows)),
        dots: L(yesNo(kf.dots)),
        controls: L(
          segments(kf.controlsPlace, [
            ['over', kf.overSlides],
            ['below', kf.underSlides],
            ['film', kf.onFilm],
          ]),
        ),
        screen: L({ ...yesNo(kf.fillScreen), visibleIf: { field: 'controls', is: 'film' } }),
        // Added later with no default: a carousel saved before it draws the same.
        corner: L({
          ...yesNo(kf.arrowsCorner),
          visibleIf: { field: 'controls', is: ['film', 'below'] },
        }),
        scrollCue: C({ ...text(kf.scrollCue), visibleIf: { field: 'controls', is: 'film' } }),
      },
      {
        content: [],
        perView: 3,
        perViewPhone: 1,
        gap: 16,
        autoplay: false,
        interval: 6,
        arrows: true,
        dots: false,
        controls: 'over',
        screen: false,
        scrollCue: '',
      },
      (p, meta) => <KitCarousel {...(p as unknown as KitCarouselProps)} load={meta?.loadLater} />,
    ),

    KitSlideNumber: kitBlock('KitSlideNumber', {}, {}, (p) => (
      <KitSlideNumber id={p.id as string} />
    )),
  }
}
