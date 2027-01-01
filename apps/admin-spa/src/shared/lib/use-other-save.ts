'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'

/** Someone else's save of the theme open here: who, and when. */
export type OtherSave = { by: string | null; at: Date }

/** How often an open editor asks, beside every return to its tab and every Save. */
const EVERY_MS = 60_000

/**
 * Whether the theme was saved somewhere else since this editor last loaded or saved it (Figma
 * frame 61): another tab, another member, or Edit code. `known` is the save time this editor has
 * seen; a later one on the server is somebody else's. Save asks first (`check`), so nobody's work
 * is written over unseen.
 */
export function useOtherSave(themeId: string, savedAt: Date) {
  const [other, setOther] = useState<OtherSave | null>(null)
  const [asking, setAsking] = useState(false)
  const leaving = useRef(false)
  const known = useRef(new Date(savedAt).getTime())
  /** Moves on with each save of our own, so an answer from before it is not taken for news. */
  const turn = useRef(0)
  const own = new Date(savedAt).getTime()

  useEffect(() => {
    // Our own rename or publish answers with the theme's new time.
    if (own > known.current) known.current = own
  }, [own])

  /** The save that came in between, or null. A question the server did not answer is no news. */
  const check = useCallback(async (): Promise<OtherSave | null> => {
    const asked = turn.current
    const last = await api.themes.lastSaved({ id: themeId }).catch(() => null)
    if (!last || asked !== turn.current) return null
    const at = new Date(last.at)
    const found = at.getTime() > known.current ? { by: last.by, at } : null
    setOther(found)
    return found
  }, [themeId])

  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === 'visible') void check()
    }
    const timer = setInterval(ask, EVERY_MS)
    window.addEventListener('focus', ask)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', ask)
    }
  }, [check])

  /** Runs our own save: what the server has after it is what this editor knows. */
  const saving = useCallback(
    async <T>(save: () => Promise<T>): Promise<T> => {
      turn.current += 1
      try {
        return await save()
      } finally {
        const last = await api.themes.lastSaved({ id: themeId }).catch(() => null)
        turn.current += 1
        if (last) known.current = Math.max(known.current, new Date(last.at).getTime())
        setOther(null)
      }
    },
    [themeId],
  )

  /** Reload: the theme as it was saved elsewhere, this editor's unsaved drafts dropped. */
  const reload = async () => {
    await api.themes.templates.discard({ themeId })
    leaving.current = true
    window.location.reload()
  }

  return {
    other,
    check,
    saving,
    /** "Save over it?" is open: Save was pressed, or Keep mine. */
    asking,
    setAsking,
    reload,
    /** The page is closing by choice: no "Leave site?" question. */
    reloading: () => leaving.current,
  }
}
