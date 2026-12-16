'use client'

import { type ReactNode, startTransition, useEffect, useRef, useState } from 'react'
import { afterLoadWhenIdle } from '../../idle'
import type { LaterLoader } from './later'
import type { LaterScope } from './later-scope'

/** Anything a shopper does on the group before opening a tab or moving a slide. */
const SIGNS = ['pointerenter', 'pointerdown', 'focusin', 'keydown'] as const

/**
 * Loads a Tabs or Carousel group's later pieces, all in one request: as soon as a pointer or the
 * keyboard reaches the group, or in a quiet moment once it is within a screen of view. `mark` goes
 * on any child of the group's element.
 */
export function useLaterPieces(load: LaterLoader) {
  const [pieces, setPieces] = useState<Record<string, ReactNode>>({})
  const [failures, setFailures] = useState(0)
  const places = useRef(new Set<string>())
  const asking = useRef(false)
  const mark = useRef<HTMLSpanElement>(null)

  const join = (id: string) => {
    places.current.add(id)
    return () => {
      places.current.delete(id)
    }
  }
  const request = () => {
    const ids = [...places.current]
    if (asking.current || ids.length === 0) return
    asking.current = true
    load(ids).then(
      (found) => {
        // A block the merchant took away meanwhile has nothing to show: its place goes empty.
        const all = Object.fromEntries(ids.map((id) => [id, found[id] ?? null]))
        startTransition(() => setPieces(all))
      },
      () => {
        asking.current = false
        setFailures((n) => n + 1)
      },
    )
  }
  const retry = () => {
    // Twice in a row: the page is older than the store's running version, so fetch it again.
    if (failures > 1) window.location.reload()
    else request()
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: `request` only reads refs and `load`.
  useEffect(() => {
    const group = mark.current?.parentElement
    if (!group) return
    // A new loader is a page drawn again (another country, say): its pieces are asked for again.
    asking.current = false
    let cancelIdle = () => {}
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        near.disconnect()
        cancelIdle = afterLoadWhenIdle(request)
      },
      { rootMargin: '100% 0px' },
    )
    near.observe(group)
    for (const sign of SIGNS) group.addEventListener(sign, request, { passive: true })
    return () => {
      near.disconnect()
      cancelIdle()
      for (const sign of SIGNS) group.removeEventListener(sign, request)
    }
  }, [load])

  const scope: LaterScope = { pieces, failed: failures > 0, request: retry, join }
  return { mark, scope }
}
