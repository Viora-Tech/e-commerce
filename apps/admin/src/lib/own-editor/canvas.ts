/**
 * SOURCE OF TRUTH: the own editor ↔ canvas frame (the real store page in design mode). WHAT
 * `wireOwnCanvas` connects an editor to the frame with `@commerce/editor-core`'s typed bridge
 * (`connectCanvas`: clicks and hovers select, toolbar Duplicate / Hide / Remove, `text` then
 * `section` per edit, `select`, `reorder`), and adds what this storefront still needs:
 * - `theme-design:state` (section names, the selection, block signatures), debounced, on ready
 *   and after changes, as the Puck editor sends it;
 * - `refresh` held back until the drafts are written (the page draws from the drafts), carrying
 *   the sections edited since, like `use-own-frame-edits`;
 * - shortcut keys pressed in the frame replayed here; unsaved theme settings painted live.
 * Plain DOM + editor-core, no React, no Puck.
 */
import type { Theme, ThemePreviewApply } from '@commerce/core/theme'
import { isThemePreviewMessage, SINGLE_SECTIONS } from '@commerce/core/theme'
import type { DesignModeState } from '@commerce/core/theme-design-mode'
import {
  type CanvasToEditor,
  connectCanvas,
  createEditorBridge,
  type Editor,
  type EditorToCanvas,
  findBySavedId,
  isHidden,
  type NodeId,
  sectionOf,
} from '@commerce/editor-core'
import { sectionName } from '../customize-insert'
import { subscribeDraftsWritten } from '../draft-writes'
import { ownBlockSignatures } from '../own-design-frame'
import { asCustomizeDoc } from './load'

/** How long changes settle before the section names and block signatures go over again. */
const STATE_SETTLE_MS = 250

const GROUPS: [part: string, location: string][] = [
  ['header', 'header-group'],
  ['main', 'template'],
  ['footer', 'footer-group'],
]

export type OwnCanvasOptions = {
  frame: () => HTMLIFrameElement | null
  origin: string
  /** The open template's name (`home`, `product`…) for sections of the page part. */
  template: () => string
  labelOf: (type: string) => string
  fieldsOf: (type: string) => Record<string, unknown> | undefined
  /** Theme settings to paint before they are saved; null: none. */
  theme: () => { settings: Theme; mode: 'light' | 'dark' } | null
  /** The + on a section's edge (`sectionNode`, before or after it); null section: empty page. */
  onAdd?: ((sectionNode: NodeId | null, before: boolean) => void) | undefined
  /** The canvas toolbar's "Ask for changes" on a section or block. */
  onAsk?: ((node: NodeId) => void) | undefined
  /** How long the page took to show an edit (measuring). */
  onTiming?: ((kind: string, ms: number) => void) | undefined
}

/** The page's sections by group, in order, as the canvas names them (hidden ones are off it). */
export function canvasZones(editor: Editor, labelOf: (type: string) => string) {
  const doc = editor.doc
  return Object.fromEntries(
    GROUPS.map(([part, location]) => {
      const root = doc.nodes[doc.parts[part] ?? '']
      const ids = root?.slots.content ?? []
      return [
        location,
        ids.flatMap((id) => {
          const node = doc.nodes[id]
          if (!node || isHidden(node)) return []
          const named = { type: node.type, props: node.props } as Parameters<typeof sectionName>[0]
          return [
            {
              id: node.sid,
              placement: null,
              name: sectionName(named, labelOf(node.type)),
              locked: SINGLE_SECTIONS.has(node.type),
            },
          ]
        }),
      ]
    }),
  )
}

/** The canvas's names for the selected node: its section's saved id and, for a block, its own. */
export function canvasSelection(editor: Editor, id: NodeId | null): DesignModeState['selected'] {
  if (!id) return null
  const section = sectionOf(editor.doc, id)
  const s = section ? editor.node(section) : undefined
  if (!s) return null
  return { sectionId: s.sid, blockId: section === id ? null : (editor.node(id)?.sid ?? null) }
}

/** A key event as the frame sent it, replayed on this document (the shell's key handler hears it). */
function replayKey(m: Extract<CanvasToEditor, { type: 'theme-design:key' }>): void {
  const { type: _type, ...key } = m
  for (const t of ['keydown', 'keyup'] as const)
    document.dispatchEvent(new KeyboardEvent(t, { ...key, bubbles: true, cancelable: true }))
}

/** Wires `editor` to the frame; returns the function that undoes it (and `paintTheme`). */
export function wireOwnCanvas(editor: Editor, options: OwnCanvasOptions) {
  const bridge = createEditorBridge({
    self: window,
    peer: () => options.frame()?.contentWindow ?? null,
    peerOrigin: options.origin,
  })
  const since = { full: false, sections: new Set<string>() }
  /** `refresh` waits for the drafts; every other message goes straight over. */
  const held: typeof bridge = {
    ...bridge,
    send(message: EditorToCanvas) {
      if (message.type === 'theme-design:refresh') {
        since.full ||= message.full === true
        return true
      }
      if (message.type === 'theme-design:section') since.sections.add(message.sectionId)
      return bridge.send(message)
    },
  }
  const post = (data: unknown) => options.frame()?.contentWindow?.postMessage(data, options.origin)

  const sendState = () => {
    const parts = editor.save()
    const state: DesignModeState = {
      type: 'theme-design:state',
      zones: canvasZones(editor, options.labelOf),
      selected: canvasSelection(editor, editor.store.get().selected),
      inspector: true,
      blocks: ownBlockSignatures(asCustomizeDoc(parts as never), options.fieldsOf),
    }
    post(state)
  }
  let stateTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleState = () => {
    if (stateTimer) clearTimeout(stateTimer)
    stateTimer = setTimeout(sendState, STATE_SETTLE_MS)
  }

  const paintTheme = () => {
    const theme = options.theme()
    if (!theme) return
    const apply: ThemePreviewApply = {
      type: 'theme-preview:apply',
      theme: theme.settings,
      mode: theme.mode,
    }
    post(apply)
  }

  const handleRaw = (event: MessageEvent) => {
    if (event.origin !== options.origin) return
    if (event.source !== options.frame()?.contentWindow) return
    if (isThemePreviewMessage(event.data) && event.data.type === 'theme-preview:ready') paintTheme()
  }
  window.addEventListener('message', handleRaw)

  const offs = [
    connectCanvas(editor, held, {
      templateOf: (part) => (part === 'main' ? options.template() : part),
      onAsk: (id) => options.onAsk?.(id),
    }),
    bridge.on('theme-design:ready', () => sendState()),
    bridge.on('theme-design:key', replayKey),
    bridge.on('theme-design:timing', (m) => options.onTiming?.(m.kind, m.ms)),
    bridge.on('theme-design:add', (m) =>
      options.onAdd?.(
        m.group === 'template' ? null : findBySavedId(editor.doc, m.sectionId),
        m.before === true,
      ),
    ),
    editor.onChange(scheduleState),
    subscribeDraftsWritten(() => {
      const { full, sections } = since
      since.full = false
      since.sections = new Set()
      bridge.send({ type: 'theme-design:refresh', full, sections: [...sections] })
    }),
  ]
  return {
    paintTheme,
    destroy() {
      if (stateTimer) clearTimeout(stateTimer)
      window.removeEventListener('message', handleRaw)
      for (const off of offs) off()
      bridge.destroy()
    },
  }
}
