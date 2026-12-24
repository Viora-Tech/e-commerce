'use client'

import { useEffect } from 'react'
import { RECENTLY_VIEWED_COOKIE, withViewed } from '@/lib/recently-viewed'

type RecordViewProps = {
  handle: string
  /** The theme draws "Recently viewed": remember this product. Else drop an old cookie. */
  keep: boolean
}

const THIRTY_DAYS = 60 * 60 * 24 * 30

/** Current cookie value, read in the browser. */
function readCookie(): string | undefined {
  const prefix = `${RECENTLY_VIEWED_COOKIE}=`
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length)
}

/**
 * Remembers this product for the Recently viewed section on later pages. A theme without that
 * section gets no cookie, and an old one is removed: the server draws the row from it, so while
 * it is set no page comes from the shared cache (`lib/edge-cache.ts`).
 */
export default function RecordView({ handle, keep }: RecordViewProps) {
  // Hooks
  useEffect(() => {
    if (!keep) {
      if (readCookie() === undefined) return
      // biome-ignore lint/suspicious/noDocumentCookie: a first-party preference cookie; the Cookie Store API is not in every browser yet.
      document.cookie = `${RECENTLY_VIEWED_COOKIE}=; path=/; max-age=0; samesite=lax`
      return
    }
    const value = encodeURIComponent(withViewed(readCookie(), handle))
    // biome-ignore lint/suspicious/noDocumentCookie: a first-party preference cookie; the Cookie Store API is not in every browser yet.
    document.cookie = `${RECENTLY_VIEWED_COOKIE}=${value}; path=/; max-age=${THIRTY_DAYS}; samesite=lax`
  }, [handle, keep])

  // Render logic
  return null
}
