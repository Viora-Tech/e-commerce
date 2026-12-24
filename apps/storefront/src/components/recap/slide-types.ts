import type { RecapSlide } from '@commerce/core/recap'
import type { RecapContent } from '@/data/recap'
import type { RecapView } from '@/lib/recap-view'

/** What every slide gets: its own data, the page's view, the words and how many slides there are. */
export type SlideProps<K extends RecapSlide['id']> = {
  slide: Extract<RecapSlide, { id: K }>
  view: RecapView
  copy: RecapContent
  total: number
}
