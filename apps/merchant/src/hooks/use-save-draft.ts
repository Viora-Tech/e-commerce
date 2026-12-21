import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { sameDraft } from '@/lib/draft-form'
import type { DraftInput } from '@/lib/draft-types'
import { queryClient } from '@/lib/query-client'
import { serverDate } from '@/lib/server-date'

export type SaveDraftResult =
  | { kind: 'saved'; id: string }
  | { kind: 'queued' }
  /** No answer: it may be saved. The next try looks for it first. */
  | { kind: 'unsure' }
  | { kind: 'refused'; message: string | null }

/** Drafts looked through after a lost answer, newest first. */
const LOOK_AT = 5
const RECENT_MS = 15 * 60_000

/** The draft a lost answer left behind: new, made by staff, and holding what was sent. */
async function findLost(sent: DraftInput[]): Promise<string | null> {
  const { items } = await api.orders.listDrafts({ source: 'staff', perPage: LOOK_AT })
  const since = Date.now() - RECENT_MS
  for (const item of items) {
    if (item.invoiceSentAt || serverDate(item.createdAt).getTime() < since) continue
    const draft = await api.orders.getDraft({ id: item.id })
    if (draft && sent.some((input) => sameDraft(draft, input))) return draft.id
  }
  return null
}

/** The lists a draft shows up in. */
export function refreshDrafts(): Promise<unknown> {
  return Promise.all(
    [['drafts', 'list'], ['drafts', 'get'], ['orders'], ['home']].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  ).catch(() => undefined)
}

/**
 * Saves a draft so that one order never becomes two drafts. With an id the server replaces the
 * draft, which is safe to repeat; without one every call makes a new draft, so after a lost answer
 * the store is searched before anything is sent again.
 */
export function useSaveDraft(startId: string | null) {
  const [id, setId] = useState(startId)
  const known = useRef(startId)
  // What was sent without an answer, before this order had a draft.
  const lost = useRef<DraftInput[]>([])

  const keep = (draftId: string) => {
    known.current = draftId
    lost.current = []
    setId(draftId)
  }

  const save = async (draft: DraftInput): Promise<SaveDraftResult> => {
    if (!known.current && lost.current.length > 0) {
      try {
        const found = await findLost(lost.current)
        if (found) keep(found)
      } catch {
        // Not knowing is no reason to make a second one.
        return { kind: 'unsure' }
      }
    }
    try {
      const saved = await api.orders.saveDraft({
        ...(known.current ? { id: known.current } : {}),
        draft,
      })
      keep(saved.id)
      await refreshDrafts()
      return { kind: 'saved', id: saved.id }
    } catch (err) {
      if (isQueued(err)) return { kind: 'queued' }
      if (!isUnsure(err)) return { kind: 'refused', message: errorMessage(err) }
      if (!known.current) lost.current = [...lost.current, draft]
      return { kind: 'unsure' }
    }
  }

  return { id, save }
}
