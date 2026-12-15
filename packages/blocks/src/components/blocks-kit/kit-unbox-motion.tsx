'use client'

import { useEffect, useRef } from 'react'
import { playUnbox } from './unbox-play'

/** Plays the Unboxing around it as the page scrolls. Draws nothing. */
export default function KitUnboxMotion() {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const host = ref.current?.parentElement
    return host ? playUnbox(host) : undefined
  }, [])

  return <span ref={ref} hidden />
}
