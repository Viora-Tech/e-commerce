'use client'

import { useEffect } from 'react'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'

type MarkDraftSeenProps = { id: string }

/**
 * Opening a draft marks it seen for this member: a shopper's checkout draft leaves the sidebar's
 * Drafts count (owner, 10 Nov 2026), and every opened draft shows dimmed in the Drafts list
 * (owner, 26 Nov 2026). The layout is only read again when the count went down.
 */
export default function MarkDraftSeen({ id }: MarkDraftSeenProps) {
  // Hooks
  const router = useRouter()

  useEffect(() => {
    let live = true
    api.orders
      .markDraftSeen({ id })
      .then((dropped) => {
        if (live && dropped) router.refresh()
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [id, router])

  // Render logic
  return null
}
