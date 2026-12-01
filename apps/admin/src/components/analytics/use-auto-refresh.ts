'use client'

import { useEffect, useRef, useState } from 'react'

const KEY = 'koo_analytics_auto_refresh'

/** Shopify's dashboard auto-refresh reloads the figures every five minutes. */
const EVERY_MS = 5 * 60 * 1000

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

function write(on: boolean) {
  try {
    if (on) window.localStorage.setItem(KEY, '1')
    else window.localStorage.removeItem(KEY)
  } catch {
    // Private windows and blocked storage: the choice lasts until the page closes.
  }
}

/**
 * "Turn on auto-refresh" in the dashboard's ⋯ menu: while on, `onTick` runs every five minutes.
 * The choice is kept per browser (off until turned on), as Shopify keeps it per viewer.
 */
export function useAutoRefresh(onTick: () => void) {
  const [on, setOn] = useState(false)
  const tick = useRef(onTick)
  tick.current = onTick

  useEffect(() => {
    setOn(read())
  }, [])

  useEffect(() => {
    if (!on) return
    const timer = window.setInterval(() => tick.current(), EVERY_MS)
    return () => window.clearInterval(timer)
  }, [on])

  const toggle = () => {
    setOn((was) => {
      write(!was)
      return !was
    })
  }

  return { on, toggle }
}
