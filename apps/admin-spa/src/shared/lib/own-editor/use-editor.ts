'use client'

/**
 * SOURCE OF TRUTH: how React reads the own editor's framework-free store. WHAT `useEditorValue`
 * subscribes one component to one slice of `editor.store` with `useSyncExternalStore`, so a
 * keystroke in one field re-renders only what reads the changed node (not the whole shell).
 * `useNode` reads one node; `useChildren` one slot's ids. No next/* imports (moves to the SPA).
 */
import type { Editor, EditorNode, EditorState, NodeId } from '@commerce/editor-core'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { OwnConfig } from './config'

export const EditorContext = createContext<Editor | null>(null)
export const OwnConfigContext = createContext<OwnConfig | null>(null)

/** The section and block types the open theme knows (`config.ts`). */
export function useOwnConfig(): OwnConfig {
  const config = useContext(OwnConfigContext)
  if (!config) throw new Error('useOwnConfig outside the own editor')
  return config
}

/** The open editor (inside the own shell). */
export function useEditor(): Editor {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('useEditor outside the own editor')
  return editor
}

const NO_ITEMS: readonly NodeId[] = []

/**
 * One slice of the editor state. `selector` runs on every store change, so keep it cheap; the
 * component re-renders only when what it returns changes (`Object.is`).
 */
export function useEditorValue<T>(selector: (state: EditorState, editor: Editor) => T): T {
  const editor = useEditor()
  const read = () => selector(editor.store.get(), editor)
  return useSyncExternalStore(editor.store.subscribe, read, read)
}

/**
 * One node. Nodes are copied on write, so the same object means nothing in it changed. The
 * doc changes in place, so `rev` alone would re-render every reader; reading the node does not.
 */
export function useNode(id: NodeId | null): EditorNode | undefined {
  return useEditorValue((_, editor) => (id ? editor.node(id) : undefined))
}

/** One slot's child ids (the same array until that slot changes). */
export function useChildren(id: NodeId, slot: string): readonly NodeId[] {
  return useEditorValue((_, editor) => editor.node(id)?.slots[slot] ?? NO_ITEMS)
}
