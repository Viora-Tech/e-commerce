import type { RecapSlide as Slide } from '@commerce/core/recap'
import type { RecapContent } from '@/data/recap'
import type { RecapView } from '@/lib/recap-view'
import SlideBrand from './slide-brand'
import SlideClub from './slide-club'
import SlideHour from './slide-hour'
import SlideIntro from './slide-intro'
import SlideOrders from './slide-orders'
import SlidePick from './slide-pick'
import SlideProduct from './slide-product'
import SlideRank from './slide-rank'
import SlideSaved from './slide-saved'
import SlideSince from './slide-since'
import SlideThanks from './slide-thanks'

type RecapSlideProps = { slide: Slide; view: RecapView; copy: RecapContent; total: number }

/** Picks the component for one slide of the story. */
export default function RecapSlide({ slide, view, copy, total }: RecapSlideProps) {
  const base = { view, copy, total }
  switch (slide.id) {
    case 'intro':
      return <SlideIntro slide={slide} {...base} />
    case 'orders':
      return <SlideOrders slide={slide} {...base} />
    case 'product':
      return <SlideProduct slide={slide} {...base} />
    case 'brand':
      return <SlideBrand slide={slide} {...base} />
    case 'saved':
      return <SlideSaved slide={slide} {...base} />
    case 'hour':
      return <SlideHour slide={slide} {...base} />
    case 'since':
      return <SlideSince slide={slide} {...base} />
    case 'rank':
      return <SlideRank slide={slide} {...base} />
    case 'pick':
      return <SlidePick slide={slide} {...base} />
    case 'club':
      return <SlideClub slide={slide} {...base} />
    case 'thanks':
      return <SlideThanks slide={slide} {...base} />
  }
}
