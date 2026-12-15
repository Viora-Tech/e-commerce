'use client'

import { useEffect, useRef } from 'react'
import { useReducedMotion } from '../../use-reduced-motion'
import { FILM } from '../blocks-kit/film-styles'

type BlocksSlideVideoProps = {
  src: string
  /** A smaller file for phones; the main one without it. */
  mobileSrc?: string | undefined
  /** Shown until the clip starts; left out for shoppers on the first slide, who get the clip. */
  poster?: string | undefined
}

/**
 * A film slide's clip: muted, on a loop, and playing only while its slide is the one on screen, so
 * a carousel of clips downloads them one at a time as the shopper reaches them. With reduced
 * motion it never plays and its picture stays.
 */
export default function BlocksSlideVideo({ src, mobileSrc, poster }: BlocksSlideVideoProps) {
  // Hooks
  const video = useRef<HTMLVideoElement>(null)
  const reduce = useReducedMotion()

  useEffect(() => {
    const clip = video.current
    if (!clip || reduce) return
    const watch = new IntersectionObserver(
      ([seen]) => {
        if (seen?.isIntersecting) void clip.play().catch(() => undefined)
        else clip.pause()
      },
      { threshold: 0.25 },
    )
    watch.observe(clip)
    return () => watch.disconnect()
  }, [reduce])

  return (
    <video ref={video} className={FILM.fill} poster={poster} muted loop playsInline preload="none">
      {mobileSrc ? <source src={mobileSrc} type="video/mp4" media="(max-width: 749px)" /> : null}
      <source src={src} type="video/mp4" />
    </video>
  )
}
