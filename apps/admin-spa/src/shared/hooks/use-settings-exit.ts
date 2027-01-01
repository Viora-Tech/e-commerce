'use client'

import { useEffect, useState } from 'react'
import { routes } from '@/lib/routes'

const KEY = 'koomerce:settings-exit'

/** True for the Settings home and every page under it: the sidebar then shows the settings menu. */
export function isSettingsPath(pathname: string): boolean {
  return pathname === routes.settings.home() || pathname.startsWith(`${routes.settings.home()}/`)
}

function readSaved(): string | null {
  try {
    return window.sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

/**
 * Where "‹ Settings" at the top of the settings sidebar leads: the last admin page opened before
 * Settings (Shopify's exit goes back to where you were), else Home. Kept for the tab's session so
 * a reload inside Settings still knows the way back.
 */
export function useSettingsExit(pathname: string): string {
  // Hooks
  const [exit, setExit] = useState<string>(routes.home())

  useEffect(() => {
    if (isSettingsPath(pathname)) {
      const saved = readSaved()
      if (saved) setExit(saved)
      return
    }
    setExit(pathname)
    try {
      window.sessionStorage.setItem(KEY, pathname)
    } catch {
      // Storage blocked: the exit still works for this visit.
    }
  }, [pathname])

  return exit
}
