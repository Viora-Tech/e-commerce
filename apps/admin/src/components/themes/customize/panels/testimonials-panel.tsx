'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { withFreshBlockIds } from '@commerce/core/theme'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import {
  quoteCards,
  quoteColumns,
  quoteLayout,
  quoteStars,
  quoteTitle,
  reviewCards,
  withQuoteStars,
  withReviews,
} from '@/lib/customize-block-panels'
import SectionIcon from '../section-icon'
import SliderField from '../slider-field'
import PanelBlocks from './panel-blocks'
import PanelChoice from './panel-choice'
import PanelSwitch from './panel-switch'

/**
 * Testimonials (frame 98): the quotes typed here as a grid or a carousel, or the store's best
 * 5-star reviews in their place. The typed quotes are only hidden, so nothing is lost.
 */
export default function TestimonialsPanel() {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, components, patch, patchBlock, openBlock, addCopy, reorder, reload } =
    useSelectedBlock()

  // Event handlers
  const handleAdd = () => {
    const made = quoteCards(components.BlocksTestimonials?.defaultProps?.content)
    const quote = (made?.props.content as TemplateSection[] | undefined)?.[0]
    if (cards && quote) addCopy(cards.props.id, quote, quotes.length)
  }
  const handleLayout = (next: string) => {
    const to = next === 'carousel' ? 'carousel' : 'grid'
    if (reviews) patchBlock(reviews.props.id, { layout: to === 'grid' ? 'grid' : 'row' })
    else if (cards) patch({ content: quoteLayout(props.content, cards.props.id, to) })
  }
  const handleColumns = (n: number) => {
    if (reviews) patchBlock(reviews.props.id, { columns: n })
    else if (cards)
      patchBlock(cards.props.id, cards.type === 'KitCarousel' ? { perView: n } : { columns: n })
  }
  const handleReviews = (on: boolean) => {
    if (!cards) return
    const fresh = withFreshBlockIds({
      type: 'KitReviewCards',
      props: {
        ...components.KitReviewCards?.defaultProps,
        id: '',
        minRating: 5,
        layout: swipes ? 'row' : 'grid',
        columns: Math.min(4, Math.max(2, quoteColumns(cards))),
      },
    } as TemplateSection)
    const content = withReviews(props.content, on, cards, fresh)
    patch({ content })
    const shown = on ? reviewCards(content) : null
    if (shown) reload(shown.props.id)
  }

  // Early returns
  const text = copy.testimonials
  const cards = quoteCards(props.content)
  const quotes = (cards?.props.content ?? []) as TemplateSection[]
  const reviews = reviewCards(props.content)
  const swipes = reviews ? reviews.props.layout !== 'grid' : cards?.type === 'KitCarousel'
  if (!cards) return null

  // Render logic
  const stars = quoteStars(quotes)
  return (
    <>
      {reviews ? null : (
        <PanelBlocks
          label={text.list}
          rows={quotes.map((quote, i) => ({
            id: quote.props.id,
            title: quoteTitle(quote) || text.fallback(i + 1),
            icon: (
              <SectionIcon
                type="Testimonials"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ),
            hidden: quote.props._hidden === true,
          }))}
          addLabel={text.add}
          onAdd={handleAdd}
          onReorder={(before, after) => reorder(cards.props.id, before, after)}
          onOpen={openBlock}
        />
      )}
      <PanelChoice
        label={copy.shared.layout}
        value={swipes ? 'carousel' : 'grid'}
        options={[
          { value: 'grid', label: copy.shared.grid },
          { value: 'carousel', label: copy.shared.carousel },
        ]}
        onChange={handleLayout}
      />
      {reviews && swipes ? null : (
        <SliderField
          label={copy.shared.columns}
          value={reviews ? Number(reviews.props.columns ?? 3) : quoteColumns(cards)}
          min={reviews ? 2 : 1}
          max={reviews ? 4 : 6}
          step={1}
          unit=""
          onChange={handleColumns}
        />
      )}
      {/* Review cards always show their stars. */}
      {reviews || stars === null ? null : (
        <PanelSwitch
          label={text.stars}
          checked={stars}
          onChange={(on) => patch({ content: withQuoteStars(props.content, on) })}
        />
      )}
      <div className="flex flex-col gap-1">
        <PanelSwitch label={text.reviews} checked={reviews !== null} onChange={handleReviews} />
        <p className="text-xs leading-4 text-muted-foreground">{text.reviewsHelp}</p>
      </div>
    </>
  )
}
