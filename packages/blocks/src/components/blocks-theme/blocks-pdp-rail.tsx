'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import type { MediaImage } from '../../types'
import Icon from '../icon'
import Picture from '../picture'
import { RAIL } from './blocks-pdp-styles'

type BlocksPdpRailProps = {
  images: MediaImage[]
  /** The picture on show. */
  slide: number
  onPick: (index: number) => void
}

type Ends = { overflows: boolean; start: boolean; end: boolean }

/** Whether the strip has more to either side of what shows. */
const endsOf = (strip: HTMLElement): Ends => ({
  overflows: strip.scrollWidth > strip.clientWidth + 1,
  start: strip.scrollLeft <= 1,
  end: strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1,
})

/**
 * The framed gallery's thumbnails: one row that scrolls sideways between two round arrows (left
 * out when every thumbnail fits), the one on show ringed in the accent colour.
 */
export default function BlocksPdpRail({ images, slide, onPick }: BlocksPdpRailProps) {
  // Hooks
  const strip = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState<Ends>({ overflows: false, start: true, end: true })

  useEffect(() => {
    const box = strip.current
    if (!box) return
    const read = () => setEnds(endsOf(box))
    const watch = new ResizeObserver(read)
    watch.observe(box)
    box.addEventListener('scroll', read, { passive: true })
    return () => {
      watch.disconnect()
      box.removeEventListener('scroll', read)
    }
  }, [])

  useEffect(() => {
    const box = strip.current
    const thumb = box?.children[slide] as HTMLElement | undefined
    if (!box || !thumb) return
    const left = thumb.offsetLeft - box.offsetLeft
    if (left < box.scrollLeft || left + thumb.offsetWidth > box.scrollLeft + box.clientWidth)
      box.scrollTo({ left: left - 3, behavior: 'smooth' })
  }, [slide])

  // Event handlers
  const handleMove = (by: 1 | -1) =>
    strip.current?.scrollBy({ left: by * strip.current.clientWidth * 0.8, behavior: 'smooth' })

  return (
    <div className={RAIL.root}>
      {ends.overflows ? (
        <button
          type="button"
          className={RAIL.arrow}
          aria-label={copy.ui.earlierPictures}
          disabled={ends.start}
          onClick={() => handleMove(-1)}
        >
          <span className="inline-flex rotate-180">
            <Icon name="arrow" size={16} />
          </span>
        </button>
      ) : null}
      <div ref={strip} className={RAIL.strip}>
        {images.map((img, i) => (
          <button
            key={img.url}
            type="button"
            className={`${RAIL.thumb} ${i === slide ? RAIL.on : RAIL.off}`}
            aria-label={copy.ui.picture(i + 1, images.length)}
            aria-current={i === slide}
            onClick={() => onPick(i)}
          >
            {img.contentType?.startsWith('video/') ? null : (
              <Picture image={img} alt="" sizes="5rem" fill ariaHidden />
            )}
          </button>
        ))}
      </div>
      {ends.overflows ? (
        <button
          type="button"
          className={RAIL.arrow}
          aria-label={copy.ui.laterPictures}
          disabled={ends.end}
          onClick={() => handleMove(1)}
        >
          <Icon name="arrow" size={16} />
        </button>
      ) : null}
    </div>
  )
}
