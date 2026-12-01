'use client'

import { useSyncExternalStore } from 'react'
import { routes } from '@/lib/routes'
import { readSidebarPins, subscribeSidebarPins } from '@/lib/sidebar-pin-store'

/**
 * Whether an app's sidebar row is pinned, and the toggle that pins or unpins it: the same pins
 * the sidebar's own button changes (`lib/sidebar-pin-store`). `pinned` is null until the sidebar
 * has mounted, so menus hide the item rather than guess.
 */
export function useAppPin(appId: string): { pinned: boolean | null; toggle: () => void } {
  // Hooks
  const pins = useSyncExternalStore(subscribeSidebarPins, readSidebarPins, () => null)

  // Helpers
  const key = routes.apps.page(appId)
  return {
    pinned: pins ? pins.pinned.has(key) : null,
    toggle: () => pins?.toggle(key),
  }
}

/** The same for many apps at once (a list's row menus): pinned keys and the toggle. */
export function useSidebarPinState() {
  return useSyncExternalStore(subscribeSidebarPins, readSidebarPins, () => null)
}
