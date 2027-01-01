'use client'

import { useEffect, useRef } from 'react'
import { publishSidebarPins } from '@/lib/sidebar-pin-store'

type SidebarPinPublisherProps = {
  /** The row keys pinned now (the defaults while nothing was saved). */
  pinned: readonly string[]
  /** Pins or unpins one row key, as the sidebar's own pin button does. */
  onToggle: (key: string) => void
}

/**
 * Shares the sidebar's pins with menus outside it (the app frame's "…", the Apps list rows) via
 * `lib/sidebar-pin-store`, so "Pin to sidebar" there moves the same row. Draws nothing.
 */
export default function SidebarPinPublisher({ pinned, onToggle }: SidebarPinPublisherProps) {
  // Hooks
  const toggleRef = useRef(onToggle)
  const keys = pinned.join(' ')

  useEffect(() => {
    toggleRef.current = onToggle
  })

  useEffect(() => {
    publishSidebarPins({
      pinned: new Set(keys.split(' ').filter(Boolean)),
      toggle: (key) => toggleRef.current(key),
    })
  }, [keys])

  useEffect(() => () => publishSidebarPins(null), [])

  // Render logic
  return null
}
