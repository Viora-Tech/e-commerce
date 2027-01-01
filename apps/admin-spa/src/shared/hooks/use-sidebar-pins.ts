'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api-client'
import { togglePin } from '@/lib/sidebar-pins'

/**
 * This member's sidebar pins, saved on the server so they follow them to any computer. Pressing
 * Pin or Unpin changes the sidebar at once (optimistic); a failed save puts it back and says so.
 * A new list from the server (the layout read again) replaces the local one.
 */
export function useSidebarPins(
  saved: string[] | null,
  failedMessage: string,
): {
  pins: string[] | null
  toggle: (key: string, defaults: readonly string[]) => void
} {
  // Hooks
  const [pins, setPins] = useState<string[] | null>(saved)
  const [seen, setSeen] = useState(saved)
  /** Bumped on every press, so only the newest save may roll the sidebar back. */
  const pressRef = useRef(0)
  // The layout read the pins again (another tab, a refresh): take the server's list.
  if (saved !== seen) {
    setSeen(saved)
    if (JSON.stringify(saved) !== JSON.stringify(seen)) setPins(saved)
  }

  // Event handlers
  const toggle = (key: string, defaults: readonly string[]) => {
    const before = pins
    const next = togglePin(before, defaults, key)
    pressRef.current += 1
    const press = pressRef.current
    setPins(next)
    api.account.setSidebarPins({ pins: next }).catch(() => {
      if (pressRef.current !== press) return
      setPins(before)
      toast.error(failedMessage)
    })
  }

  return { pins, toggle }
}
