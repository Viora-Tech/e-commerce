'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { useReducedMotion } from '../../use-reduced-motion'
import Icon from '../icon'
import { BROWSER } from './review-styles'

export type PhotoSlide = {
  key: string
  photo: string
  name: string
  rating: number
  product: { title: string; handle: string } | null
}

export type KitPhotoBrowserProps = {
  slides: PhotoSlide[]
  address: string
  /** The editor: the first photo stays. */
  still: boolean
}

const EVERY_MS = 4500

/**
 * The slideshow of `KitReviewPhotos`: a photo every 4.5 seconds with a filling line under it. It
 * waits while pointed at or off screen; a click moves on, and is the only way with reduced motion.
 */
export default function KitPhotoBrowser({ slides, address, still }: KitPhotoBrowserProps) {
  // Hooks
  const reduce = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  const [turn, setTurn] = useState(0)
  const [held, setHeld] = useState(false)
  const [seen, setSeen] = useState(true)
  const [host, setHost] = useState('')

  useEffect(() => {
    const el = box.current
    if (!el) return
    setHost(window.location.host)
    const watch = new IntersectionObserver(([entry]) => setSeen(entry?.isIntersecting === true))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `turn` starts the wait again after a click.
  useEffect(() => {
    if (still || held || !seen || reduce || slides.length < 2) return
    const timer = window.setTimeout(() => setTurn((t) => t + 1), EVERY_MS)
    return () => window.clearTimeout(timer)
  }, [turn, still, held, seen, reduce, slides.length])

  // Event handlers
  const handleEnter = () => setHeld(true)
  const handleLeave = () => {
    setHeld(false)
    setTurn((t) => t + 1)
  }
  const handleClick = (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest('a')) setTurn((t) => t + 1)
  }

  // Render logic
  const at = turn % slides.length

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: waiting under the pointer is an extra; the photos move on by themselves.
    <div ref={box} className={BROWSER.box} onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      <div aria-hidden="true" className={BROWSER.bar}>
        <span className="flex gap-[0.4375rem]">
          <i className={BROWSER.dot} />
          <i className={BROWSER.dot} />
          <i className={BROWSER.dot} />
        </span>
        <span className={BROWSER.address}>
          <Icon name="shield" size={12} />
          {address || `${host}/reviews`}
        </span>
        <span className={BROWSER.count}>{`${at + 1} / ${slides.length}`}</span>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a pointer shortcut over photos that move on by themselves. */}
      <div className={BROWSER.screen} onClick={handleClick}>
        {slides.map((slide, i) => (
          <figure
            key={slide.key}
            data-active={i === at ? '' : undefined}
            className={`group/slide ${BROWSER.slide}`}
          >
            <img
              src={slide.photo}
              alt={copy.reviews.photoAlt(slide.name, slide.product?.title ?? '')}
              loading="lazy"
              decoding="async"
              className={BROWSER.image}
            />
            <figcaption className={BROWSER.caption}>
              <span aria-hidden="true" className={BROWSER.stars}>
                {'★'.repeat(slide.rating)}
              </span>
              <span className={BROWSER.name}>{slide.name}</span>
              {slide.product ? (
                <a href={`/products/${slide.product.handle}`} className={BROWSER.product}>
                  {slide.product.title}
                </a>
              ) : null}
            </figcaption>
          </figure>
        ))}
      </div>
      <div aria-hidden="true" className={BROWSER.progress}>
        <span
          key={turn}
          className={BROWSER.fill}
          style={held || still ? { animationPlayState: 'paused' } : undefined}
        />
      </div>
    </div>
  )
}
