'use client'

import { type CSSProperties, useEffect, useRef, useState } from 'react'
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
  /** Seconds for each photo; unset, 4.5 and the next one as the pointer leaves. */
  seconds?: number | undefined
  raised?: boolean | undefined
  /** The editor: the first photo stays. */
  still: boolean
}

const EVERY_MS = 4500

/**
 * The slideshow of `KitReviewPhotos`: a photo every 4.5 seconds with a filling line under it. It
 * waits while pointed at or off screen; a click moves on, and is the only way with reduced motion.
 * With `seconds` the filling line is the clock: held, it stops, then finishes the same photo.
 */
export default function KitPhotoBrowser({
  slides,
  address,
  seconds,
  raised,
  still,
}: KitPhotoBrowserProps) {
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

  const own = typeof seconds === 'number' && seconds > 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: `turn` starts the wait again after a click.
  useEffect(() => {
    if (own || still || held || !seen || reduce || slides.length < 2) return
    const timer = window.setTimeout(() => setTurn((t) => t + 1), EVERY_MS)
    return () => window.clearTimeout(timer)
  }, [turn, own, still, held, seen, reduce, slides.length])

  // Event handlers
  const handleEnter = () => setHeld(true)
  const handleLeave = () => {
    setHeld(false)
    if (!own) setTurn((t) => t + 1)
  }
  const handleClick = (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest('a')) setTurn((t) => t + 1)
  }

  const handleFocus = (e: React.FocusEvent) => {
    if (own && (e.target as HTMLElement).matches(':focus-visible')) setHeld(true)
  }
  const handleBlur = () => {
    if (own) setHeld(false)
  }
  const handleFilled = () => {
    if (own && slides.length > 1) setTurn((t) => t + 1)
  }

  // Render logic
  const waits = held || still || (own && !seen)
  const time = own ? ({ '--photo-time': `${Math.min(60, seconds)}s` } as CSSProperties) : undefined
  const at = turn % slides.length

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: waiting under the pointer is an extra; the photos move on by themselves.
    <div
      ref={box}
      className={raised ? `${BROWSER.box} ${BROWSER.raised}` : BROWSER.box}
      style={time}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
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
          onAnimationEnd={handleFilled}
          style={waits ? { animationPlayState: 'paused' } : undefined}
        />
      </div>
    </div>
  )
}
