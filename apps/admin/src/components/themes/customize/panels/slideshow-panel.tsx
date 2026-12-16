'use client'

import type { TemplateSection } from '@commerce/core/theme'
import ProductThumb from '@/components/products/product-thumb'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { carouselControls, findInside, mapInside, withProps } from '@/lib/customize-block-panels'
import { blockDetail, slideRow } from '@/lib/customize-row-detail'
import SliderField from '../slider-field'
import PanelBlocks from './panel-blocks'
import PanelChoice from './panel-choice'
import PanelSwitch from './panel-switch'

const SLIDE = 'BlocksSlide'

/**
 * Slideshow (frame 97): its slides with a small picture each, then how they move. The slides and
 * the movement are the section's Carousel's; the height is each slide's, set on all at once.
 */
export default function SlideshowPanel() {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, components, patch, patchBlock, openBlock, addCopy, reorder } = useSelectedBlock()

  // Helpers
  const pictureOf = (slide: TemplateSection) => (slide.props.image as { url?: string })?.url || null
  const titleOf = (slide: TemplateSection, i: number) =>
    slideRow('', slide, i, null).detail || blockDetail(slide, null) || text.fallback(i + 1)

  // Event handlers
  const handleAdd = () => {
    const made = components.BlocksSlideshow?.defaultProps?.content
    const slide = findInside(made, [SLIDE]) ?? { type: SLIDE, props: { id: '', content: [] } }
    addCopy(carouselId, slide, slides.length)
  }
  const handleHeight = (height: string) =>
    patch({
      content: mapInside(props.content, (b) => (b.type === SLIDE ? withProps(b, { height }) : b)),
    })
  const handleControls = (next: string) =>
    patchBlock(carouselId, {
      arrows: next === 'arrows' || next === 'both',
      dots: next === 'dots' || next === 'both',
    })

  // Early returns
  const text = copy.slideshow
  const carousel = findInside(props.content, ['KitCarousel'])
  const carouselId = String(carousel?.props.id)
  const slides = (carousel?.props.content ?? []) as TemplateSection[]
  if (!carousel) return null

  // Render logic
  // A full film fills the screen by itself.
  const sized = slides.filter((s) => s.type === SLIDE && s.props.look !== 'film')
  const heights = new Set(sized.map((s) => String(s.props.height ?? 'medium')))
  const controls = carouselControls(carousel.props)

  return (
    <>
      <PanelBlocks
        label={text.list}
        rows={slides.map((slide, i) => ({
          id: slide.props.id,
          title: titleOf(slide, i),
          icon: <ProductThumb url={pictureOf(slide)} className="size-6 [&_img]:size-full" />,
          hidden: slide.props._hidden === true,
        }))}
        addLabel={text.add}
        onAdd={handleAdd}
        onReorder={(before, after) => reorder(carouselId, before, after)}
        onOpen={openBlock}
      />
      <PanelSwitch
        label={text.autoplay}
        checked={carousel.props.autoplay === true}
        onChange={(autoplay) => patchBlock(carouselId, { autoplay })}
      />
      {carousel.props.autoplay === true ? (
        <SliderField
          label={text.every}
          value={Number(carousel.props.interval ?? 6)}
          min={2}
          max={30}
          step={1}
          unit="s"
          onChange={(interval) => patchBlock(carouselId, { interval })}
        />
      ) : null}
      {sized.length > 0 ? (
        <PanelChoice
          label={copy.shared.height}
          value={heights.size === 1 ? ([...heights][0] ?? '') : ''}
          options={[
            { value: 'small', label: copy.shared.small },
            { value: 'medium', label: copy.shared.medium },
            { value: 'large', label: copy.shared.large },
          ]}
          onChange={handleHeight}
        />
      ) : null}
      <PanelChoice
        label={text.controls}
        value={controls}
        options={[
          { value: 'arrows', label: text.arrows },
          { value: 'dots', label: text.dots },
          { value: 'both', label: text.both },
          ...(controls === 'none' ? [{ value: 'none', label: text.none }] : []),
        ]}
        onChange={handleControls}
      />
    </>
  )
}
