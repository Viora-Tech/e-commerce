'use client'

import { useGetPuck } from '@puckeditor/core'
import { useEffect, useRef, useState } from 'react'
import {
  type CustomizeDoc,
  FOOTER_ZONE,
  HEADER_ZONE,
  MAIN_ZONE,
  zoneSections,
} from './customize-doc'
import { useCustomizePuck } from './customize-puck'
import { useStorageScope } from './storage-scope'

/** The first-visit tips in order, each with the part of the editor it points at (`data-tip`). */
export const TIP_STEPS = ['sections', 'settings', 'save'] as const
export type TipStep = (typeof TIP_STEPS)[number]

/** Seen once per member in this browser: the server keeps no such note yet. */
const seenKey = (userId: string) => `customize.tips.v1:user:${userId}`

export type EditorTips = {
  /** The tip on screen, or null. */
  step: TipStep | null
  next: () => void
  /** Skip, Escape and the last tip's Done. */
  end: () => void
  /** "Show tips again" in the ⋯ menu. */
  start: () => void
}

/**
 * The editor's three first-visit tips (frame 77). They start by themselves once per member, not
 * when a link opened the editor on one panel (`?panel=`), and again from the ⋯ menu. The settings
 * panel shows only with something picked, so its tip picks the first section and lets go of it
 * at the end.
 */
export function useEditorTips(showSections: () => void): EditorTips {
  // Hooks
  const userId = useStorageScope()?.userId
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const getPuck = useGetPuck()
  const [at, setAt] = useState<number | null>(null)
  const pickedHere = useRef(false)
  useEffect(() => {
    if (!userId || new URLSearchParams(window.location.search).has('panel')) return
    try {
      if (!window.localStorage.getItem(seenKey(userId))) setAt(0)
    } catch {
      // Storage blocked: no tips, or they would come back on every visit.
    }
  }, [userId])

  // Event handlers
  const start = () => {
    showSections()
    setAt(0)
  }
  const end = () => {
    setAt(null)
    if (pickedHere.current) dispatch({ type: 'setUi', ui: { itemSelector: null } })
    pickedHere.current = false
    if (!userId) return
    try {
      window.localStorage.setItem(seenKey(userId), '1')
    } catch {
      // Storage blocked: nothing to remember.
    }
  }
  const next = () => {
    const to = (at ?? 0) + 1
    if (to >= TIP_STEPS.length) {
      end()
      return
    }
    const { appState, selectedItem } = getPuck()
    if (TIP_STEPS[to] === 'settings' && !selectedItem) {
      const data = appState.data as unknown as CustomizeDoc
      const zone = [MAIN_ZONE, HEADER_ZONE, FOOTER_ZONE].find((z) => zoneSections(data, z).length)
      if (zone) {
        pickedHere.current = true
        dispatch({ type: 'setUi', ui: { itemSelector: { index: 0, zone } } })
      }
    }
    setAt(to)
  }

  return { step: at === null ? null : (TIP_STEPS[at] ?? null), next, end, start }
}
