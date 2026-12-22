'use client'

import { type ComponentProps, useEffect, useRef } from 'react'
import { useReducedMotion } from '../use-reduced-motion'
import { lightOnData } from '../video-play'

type InViewVideoProps = Omit<ComponentProps<'video'>, 'autoPlay' | 'preload' | 'ref'> & {
  /** Plays by itself (muted) while it is on screen. */
  autoplay?: boolean | undefined
}

/** Share of the clip that must be on screen before it plays. */
const THRESHOLD = 0.25

/**
 * A clip below the first screen: nothing of it downloads with the page while its poster shows
 * (`preload="none"`; without a poster only its opening metadata, for a first frame), and an
 * autoplaying one starts only once a quarter of it is on screen and pauses when it leaves, so a page of clips downloads them one at a time as the shopper reaches them.
 * It stays on its poster under reduced motion, and on a connection that asked to save data or is
 * on 2G (`lightOnData`); a clip with `controls` can still be played by hand. The first clip on
 * screen (a hero) keeps the browser's own autoplay instead, so it starts without waiting for JS.
 */
export default function InViewVideo({ autoplay = false, children, ...props }: InViewVideoProps) {
  // Hooks
  const video = useRef<HTMLVideoElement>(null)
  const reduce = useReducedMotion()

  useEffect(() => {
    const clip = video.current
    if (!clip || !autoplay || reduce || lightOnData()) return
    const watch = new IntersectionObserver(
      ([seen]) => {
        if (seen?.isIntersecting) void clip.play().catch(() => undefined)
        else clip.pause()
      },
      { threshold: THRESHOLD },
    )
    watch.observe(clip)
    return () => watch.disconnect()
  }, [autoplay, reduce])

  return (
    <video
      ref={video}
      {...props}
      muted={autoplay || props.muted}
      preload={props.poster ? 'none' : 'metadata'}
    >
      {children}
    </video>
  )
}
