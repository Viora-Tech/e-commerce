'use client'

/**
 * SOURCE OF TRUTH: listens for the own editor's shortcuts (`keys.ts` says what each does). Keys
 * pressed in the canvas frame arrive replayed on this document (`canvas.ts`), so they work after
 * a click on the page too.
 */
import type { Editor } from '@commerce/editor-core'
import { useEffect, useRef } from 'react'
import { keyAction } from './keys'

export function useEditorKeys(editor: Editor, onSave: () => void): void {
  const save = useRef(onSave)
  useEffect(() => {
    save.current = onSave
  })
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const action = keyAction(event, editor)
      if (!action) return
      event.preventDefault()
      if (action === 'save') save.current()
      else action()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [editor])
}
