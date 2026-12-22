'use client'

import { useEffect, useRef } from 'react'
import { useReducedMotion } from '../../use-reduced-motion'
import { lightOnData } from '../../video-play'
import { FILM } from '../blocks-kit/film-styles'

type BlocksSlideVideoProps = {
  src: string
  /** A smaller file for phones; the main one without it. */
  mobileSrc?: string | undefined
  /** Shown until the clip starts; left out for shoppers on the first slide, who get the clip. */
  poster?: string | undefined
  /** The picture is fetched when the slide comes up, not with the page. */
  posterLater?: boolean | undefined
  /** The whole clip shows, its sides faded, rather than filling the slide. */
  whole?: boolean | undefined
  /** Plays once from its start each time the slide comes up; the carousel waits for its end. */
  toEnd?: boolean | undefined
}

/**
 * A film slide's clip: muted, on a loop, and playing only while its slide is the one on screen, so
 * a carousel of clips downloads them one at a time as the shopper reaches them. With reduced
 * motion, or on a connection that asked to save data or is on 2G (`lightOnData`), it never plays
 * and its picture stays.
 */
export default function BlocksSlideVideo({
  src,
  mobileSrc,
  poster,
  posterLater = false,
  whole = false,
  toEnd = false,
}: BlocksSlideVideoProps) {
  // Hooks
  const video = useRef<HTMLVideoElement>(null)
  const reduce = useReducedMotion()

  useEffect(() => {
    const clip = video.current
    const still = reduce || lightOnData()
    if (!clip || (still && !posterLater)) return
    const watch = new IntersectionObserver(
      ([seen]) => {
        if (seen?.isIntersecting) {
          if (posterLater && poster && !clip.poster) clip.poster = poster
          if (still) return
          if (toEnd) clip.currentTime = 0
          void clip.play().catch(() => undefined)
        } else clip.pause()
      },
      { threshold: 0.25 },
    )
    watch.observe(clip)
    return () => watch.disconnect()
  }, [reduce, posterLater, poster, toEnd])

  return (
    <video
      ref={video}
      className={whole ? FILM.whole : FILM.fill}
      poster={posterLater ? undefined : poster}
      data-to-end={toEnd ? '' : undefined}
      muted
      loop={!toEnd}
      playsInline
      preload="none"
    >
      {mobileSrc ? <source src={mobileSrc} type="video/mp4" media="(max-width: 749px)" /> : null}
      <source src={src} type="video/mp4" />
    </video>
  )
}
