'use client'

import { useEffect, useState } from 'react'
import { api } from '@/lib/api-client'

/**
 * SOURCE OF TRUTH KEYWORDS: useStoreId, webhookStoreId
 * WHAT:  The current store's id, for the webhook addresses app pages show merchants.
 * WHY:   Courier pages showed `…/<store id>`, so a merchant had to find their id themselves.
 *        Every app page that shows a webhook address now shows the real one.
 * WHERE: Courier and payment Connect pages, SES setup. `null` until the store has loaded.
 */
let cached: Promise<string | null> | null = null

export function useStoreId(): string | null {
  const [storeId, setStoreId] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    cached ??= api.store
      .current()
      .then((s) => s?.id ?? null)
      .catch(() => {
        cached = null
        return null
      })
    cached.then((id) => {
      if (live) setStoreId(id)
    })
    return () => {
      live = false
    }
  }, [])

  return storeId
}

/** The id to put in a shown webhook address: the real one, or a placeholder while it loads. */
export const webhookStoreId = (storeId: string | null) => storeId ?? '<store id>'
