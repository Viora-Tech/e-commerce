'use client'

import type { Theme } from '@commerce/core/theme'
import { useContext, useEffect, useRef } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { CustomizeDoc } from './customize-doc'
import { useCustomizePuck } from './customize-puck'
import { ThemePreviewContext } from './customize-theme-context'
import { themeSettingsOf } from './theme-settings-history'
import { describeStep, type UndoState } from './undo-steps'

/** A row under Undo: what was done, when, and how many undos go back to just after it. */
export type UndoStep = { id: string; label: string; minutes: number | null; back: number }

/** The frame's "last 10 steps". */
const MAX_STEPS = 10

type HistoryState = {
  data: CustomizeDoc
  ui?: { itemSelector?: { index: number; zone?: string } | null } & Record<string, unknown>
}

/**
 * The last steps of the undo history in words, newest first, then the page as it was opened when
 * the list reaches that far. Read on demand (the menu opening): comparing states on every
 * keystroke would cost typing.
 */
export function useUndoSteps() {
  // Hooks
  const words = useCopy(customizeContent.undoSteps)
  const history = useCustomizePuck((s) => s.history)
  const components = useCustomizePuck((s) => s.config.components)
  const settings = useContext(ThemePreviewContext)
  const opened = useRef<Theme | null>(null)
  if (opened.current === null) opened.current = settings
  /** When each step was made: Puck keeps none. */
  const times = useRef(new Map<string, number>())
  const { histories, index } = history
  useEffect(() => {
    for (const h of histories)
      if (h.id && !times.current.has(h.id)) times.current.set(h.id, Date.now())
  }, [histories])

  // Helpers
  const labelOf = (type: string) =>
    (components as Record<string, { label?: string | undefined }>)[type]?.label ?? type

  const stateAt = (i: number): UndoState | null => {
    const state = histories[i]?.state as HistoryState | undefined
    const theme = themeSettingsOf(state?.ui) ?? opened.current
    if (!state?.data || !theme) return null
    const at = state.ui?.itemSelector
    const zone = at?.zone ?? 'root:default-zone'
    const siblings =
      zone === 'root:default-zone' ? state.data.content : (state.data.zones?.[zone] ?? [])
    const id = at ? siblings[at.index]?.props.id : null
    return { data: state.data, settings: theme, selected: typeof id === 'string' ? id : null }
  }

  const readSteps = (): UndoStep[] => {
    const out: UndoStep[] = []
    const now = Date.now()
    let i = index
    for (; i > 0 && out.length < MAX_STEPS; i--) {
      const before = stateAt(i - 1)
      const after = stateAt(i)
      const label = before && after ? describeStep(before, after, words, labelOf) : null
      if (!label) continue
      const id = histories[i]?.id ?? String(i)
      const at = times.current.get(id)
      out.push({
        id,
        label,
        minutes: at === undefined ? null : Math.floor((now - at) / 60_000),
        back: index - i,
      })
    }
    if (i === 0 && index > 0)
      out.push({ id: 'opened', label: words.opened, minutes: null, back: index })
    return out
  }

  return { history, readSteps }
}
