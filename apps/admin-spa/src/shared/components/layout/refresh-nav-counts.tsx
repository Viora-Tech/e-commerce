'use client'

import { useEffect } from 'react'
import { hasUnsaved, noteRefreshed } from '@/lib/focus-refresh'
import { NAV_COUNTS_EVENT } from '@/lib/nav-counts'
import { useRouter } from '@/lib/navigation'

/** Calls finishing close together (a bulk booking) make one refresh. */
const QUIET_MS = 600
/** A dialog open or a form unsaved: look again this often. */
const RETRY_MS = 1000
/** Once more after this: counts a worker fills a moment later (GST Queue after shipping). */
const LATE_MS = 5000

/** Nothing may move under the merchant: a dialog or sheet is open, or a form is unsaved. */
function mustWait(): boolean {
  if (!navigator.onLine || hasUnsaved()) return true
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
}

/**
 * Reads the page again after a booking, a status change or an invoice action (`lib/nav-counts`),
 * so the sidebar counts follow at once instead of after a hard refresh. A server-component
 * refresh keeps client state; it waits until open dialogs close and unsaved forms are saved.
 * Renders nothing.
 */
export default function RefreshNavCounts() {
  // Hooks
  const router = useRouter()

  useEffect(() => {
    let timers: number[] = []
    const clearAll = () => {
      for (const t of timers) window.clearTimeout(t)
      timers = []
    }
    // `attempt` is defined below and only runs from a timer, after both exist.
    const later = (ms: number): void => {
      timers.push(window.setTimeout(() => attempt(), ms))
    }
    const attempt = () => {
      if (mustWait()) return later(RETRY_MS)
      noteRefreshed()
      router.refresh()
    }
    const onChanged = () => {
      clearAll()
      later(QUIET_MS)
      later(LATE_MS)
    }
    window.addEventListener(NAV_COUNTS_EVENT, onChanged)
    return () => {
      window.removeEventListener(NAV_COUNTS_EVENT, onChanged)
      clearAll()
    }
  }, [router])

  return null
}
