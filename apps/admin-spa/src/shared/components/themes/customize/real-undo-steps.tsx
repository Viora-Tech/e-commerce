'use client'

import { useGetPuck } from '@puckeditor/core'
import { useLayoutEffect, useRef } from 'react'
import { useCustomizePuck } from '@/lib/customize-puck'
import { withoutEmptySteps } from '@/lib/undo-steps'

/**
 * Keeps only real edits in Puck's undo history (`withoutEmptySteps`), so Undo is off until there
 * is one and each press, Ctrl+Z included, takes back something the merchant sees. Runs once per
 * new step, which Puck adds when typing pauses, never per key. Renders nothing; lives inside
 * `<Puck>`.
 */
export default function RealUndoSteps() {
  // Hooks
  const getPuck = useGetPuck()
  const histories = useCustomizePuck((s) => s.history.histories)
  const known = useRef(new Set<string>())

  useLayoutEffect(() => {
    const { history, appState } = getPuck()
    const last = histories.at(-1)
    // Undone steps wait for Redo. An edit newer than the last step (typed this instant) is about
    // to add a step of its own, and setting the history now would drop it.
    if (!last || history.index !== histories.length - 1 || last.state.data !== appState.data) return
    const real = withoutEmptySteps(histories, known.current)
    if (real === histories) return
    // Setting the history also shows its last state: keep what is selected and open now.
    const shown = { ...last.state, ui: appState.ui }
    history.setHistories([
      ...real.slice(0, -1),
      { ...real.at(-1), state: shown },
    ] as typeof histories)
  }, [histories, getPuck])

  return null
}
