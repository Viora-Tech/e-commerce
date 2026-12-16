'use client'

import { isThemePreviewMessage, type ThemePreviewApply } from '@commerce/core/theme'
import {
  type DesignAction,
  type DesignModeMessage,
  isDesignAction,
  isDesignKey,
  isDesignModeMessage,
} from '@commerce/core/theme-design-mode'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import type { PuckAction } from '@puckeditor/core'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { onPlayAnimation, requestAskAi } from './customize-canvas-events'
import { type CustomizeDoc, MAIN_ZONE } from './customize-doc'
import { sectionName } from './customize-insert'
import { anchorInFrame, useRequestInsert } from './customize-insert-context'
import { getLayerHover, setLayerHover, subscribeLayerHover } from './customize-layers'
import { useCustomizePuck } from './customize-puck'
import { locateBlock, zoneItems } from './customize-slots'
import { menuWords, useStoreMenus } from './customize-store-menus'
import {
  useImportedTheme,
  useLiquidBlocks,
  usePreviewMode,
  useThemePreview,
} from './customize-theme-context'
import {
  designFrameSelection,
  designFrameZones,
  puckIdForSection,
  sectionIdForPuck,
} from './liquid-design-frame'
import { ownBlockSignatures, ownFrameSelection, ownFrameZones } from './own-design-frame'
import { useImportedFrameMode } from './use-imported-frame-mode'
import { useOwnFrameEdits } from './use-own-frame-edits'

/** How long edits must settle before the page re-renders the sections that changed. */
const SETTLE_MS = 180

/** A stable empty record, so the memo below holds while no theme is loaded. */
const NONE = {}

type FrameOptions = {
  /** Inspector on: clicks select. Off: links navigate like on the store. */
  inspector: boolean
  /** The frame landed on a page (its first load, a reload, or a link followed inside it). */
  onPage: (path: string) => void
}

/**
 * A shortcut pressed while focus was in the page (another origin, so none of the editor's key
 * listeners heard it): replayed on the editor's document, so the same handlers run as for a press
 * here: `customize-hotkeys` (Delete, Cmd/Ctrl+D/C/V, Shift+H, Alt+arrows, Esc), `useEditorKeys`
 * (save, command bar, add section, devices), full view's backslash, and Puck's own undo/redo, which
 * reads `code` and the modifiers exactly as from a real press. The key-up lets go of the key in
 * Puck's held-keys store.
 */
function replayKey(key: Omit<KeyboardEventInit, 'bubbles' | 'cancelable'>): void {
  for (const type of ['keydown', 'keyup'] as const)
    document.dispatchEvent(new KeyboardEvent(type, { ...key, bubbles: true, cancelable: true }))
}

/** Our own theme: the page's section ids are the Puck ids. */
const ownId = (doc: CustomizeDoc, id: string | null): string | null =>
  id && locateBlock(doc, id) ? id : null

/** Duplicate, hide or remove a section, as the Layers menu and the shortcuts do. */
function runAction(
  dispatch: (action: PuckAction) => void,
  doc: CustomizeDoc,
  puckId: string,
  action: DesignAction,
): void {
  const at = locateBlock(doc, puckId)
  if (!at) return
  if (action === 'ask') {
    // The AI panel, aimed at this section (as the drawn canvas's "Ask for changes").
    const block = zoneItems(doc, at.zone)[at.index]
    dispatch({ type: 'setUi', ui: { itemSelector: at } })
    if (block) requestAskAi({ blockId: puckId, label: sectionName(block, block.type) })
  } else if (action === 'duplicate') {
    dispatch({ type: 'duplicate', sourceIndex: at.index, sourceZone: at.zone })
  } else if (action === 'remove') {
    dispatch({ type: 'setUi', ui: { itemSelector: null } })
    dispatch({ type: 'remove', index: at.index, zone: at.zone })
  } else {
    const block = zoneItems(doc, at.zone)[at.index]
    if (!block) return
    dispatch({
      type: 'replace',
      destinationIndex: at.index,
      destinationZone: at.zone,
      data: { ...block, props: { ...block.props, _hidden: block.props._hidden !== true } },
    })
  }
}

/**
 * Keeps the canvas (the real store page in a frame) in step with the editor: once the page says
 * it is ready (and after any reload or link followed), it gets every imported section with its
 * unsaved settings and names, the selection and the Inspector switch, again on each change. Back
 * from the page: a click selects a section, the toolbar asks AI for changes to it, duplicates, hides or
 * removes it, the
 * + on its edge opens the Add popover there, hovering lights its Layers row (and a
 * hovered row outlines it there), and a page change is reported to `onPage`. Messages go only
 * to and are taken only from `origin` and that frame.
 */
export function useThemeScriptsFrame(
  frame: RefObject<HTMLIFrameElement | null>,
  origin: string,
  { inspector, onPage }: FrameOptions,
) {
  const [ready, setReady] = useState(0)
  const theme = useImportedTheme()
  const { focus, setFocus } = useLiquidBlocks()
  const doc = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const requestInsert = useRequestInsert()
  const selectedId = useCustomizePuck((s) => {
    const id = s.selectedItem?.props?.id
    return typeof id === 'string' ? id : null
  })
  const components = useCustomizePuck((s) => s.config.components)
  const emptyCopy = useCopy(customizeContent.emptyCanvas)
  const storeMenus = useStoreMenus()
  const settings = useThemePreview()
  const mode = usePreviewMode()
  // Our own theme: the server draws the page from the drafts; only names and marks go over.
  const own = theme === null
  const schemas = theme?.schemas ?? NONE
  const locale = theme?.schemaLocale ?? NONE
  // Serialising every section is the costly part: only when the page or selection changed.
  const message = useMemo(
    () =>
      JSON.stringify({
        type: 'theme-design:state',
        zones: own
          ? ownFrameZones(doc, (type) => components[type]?.label ?? type)
          : designFrameZones(doc, schemas, locale, (type) => components[type]?.label ?? type),
        selected: own
          ? ownFrameSelection(selectedId, focus, doc)
          : designFrameSelection(doc, schemas, selectedId, focus),
        inspector,
        // Our own theme with an empty template: the page draws a placeholder with these words.
        empty: own && doc.content.every((s) => s.props._hidden === true) ? emptyCopy : undefined,
        // Our own sections: each one's list items, so a click selects one as a block.
        blocks: ownBlockSignatures(
          doc,
          (type) =>
            type === LIQUID_SECTION
              ? undefined
              : (components[type]?.fields as Record<string, unknown> | undefined),
          (type, list, item) =>
            type === 'Footer' && list === 'menus'
              ? menuWords(storeMenus, item)
              : { texts: [], links: [] },
        ),
      }),
    [own, doc, components, schemas, locale, selectedId, focus, inspector, emptyCopy, storeMenus],
  )
  // Our own sections, on any theme: each edit reaches the page as a word, a section, or (rarely)
  // a refetch. An imported theme's own sections go with the state above.
  useOwnFrameEdits(frame, origin, !own)
  useImportedFrameMode(frame, origin, !own, ready)
  // The latest doc and callbacks for the message handler, without re-subscribing on every edit.
  const latest = useRef({ doc, schemas, onPage, own, settings, mode })

  useEffect(() => {
    latest.current = { doc, schemas, onPage, own, settings, mode }
  })

  useEffect(() => {
    const post = (data: DesignModeMessage | ThemePreviewApply) =>
      frame.current?.contentWindow?.postMessage(data, origin)
    // A section's page id ↔ its Puck id: the same for our own sections.
    const toPuck = (sectionId: string) => {
      const { doc: current, schemas: known, own: mine } = latest.current
      return mine ? ownId(current, sectionId) : puckIdForSection(current, known, sectionId)
    }
    const toSection = (puckId: string | null) => {
      const { doc: current, schemas: known, own: mine } = latest.current
      return mine ? ownId(current, puckId) : sectionIdForPuck(current, known, puckId)
    }
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      // Our own theme's page: its unsaved Theme settings are painted live, as on Puck's canvas.
      if (isThemePreviewMessage(event.data) && event.data.type === 'theme-preview:ready') {
        const { settings: next, mode: shown, own: mine } = latest.current
        if (mine && next) post({ type: 'theme-preview:apply', theme: next, mode: shown })
        return
      }
      if (isDesignKey(event.data)) {
        const { type: _type, ...key } = event.data
        replayKey(key)
        return
      }
      if (!isDesignModeMessage(event.data)) return
      const data = event.data
      const { doc: current } = latest.current
      if (data.type === 'theme-design:ready') {
        setReady((n) => n + 1)
        if (typeof data.path === 'string' && data.path.startsWith('/'))
          latest.current.onPage(data.path)
        return
      }
      // How long an edit took to show on the page (our own theme), for measuring the canvas.
      if (data.type === 'theme-design:timing') {
        if (typeof data.ms === 'number')
          console.info(`[customize] canvas ${data.kind} ${Math.round(data.ms)} ms`)
        return
      }
      if (data.type === 'theme-design:hovered') {
        setLayerHover(data.sectionId ? toPuck(data.sectionId) : null, 'canvas')
        return
      }
      // The + on a section's edge: the Add popover beside it, adding after (or before) that section.
      if (data.type === 'theme-design:add') {
        // The empty page's "Add section": at the end of the template, as Layers' Template row.
        if (data.group === 'template') {
          const el = frame.current
          if (!el || typeof data.rect !== 'object' || data.rect === null) return
          const index = zoneItems(current, MAIN_ZONE).length
          requestInsert({ zone: MAIN_ZONE, index, anchor: anchorInFrame(el, data.rect) })
          return
        }
        const puckId = toPuck(data.sectionId)
        const at = puckId ? locateBlock(current, puckId) : null
        const el = frame.current
        if (!at || !el || typeof data.rect !== 'object' || data.rect === null) return
        requestInsert({
          zone: at.zone,
          index: data.before === true ? at.index : at.index + 1,
          anchor: anchorInFrame(el, data.rect),
        })
        return
      }
      if (data.type !== 'theme-design:clicked' && data.type !== 'theme-design:action') return
      const puckId = toPuck(data.sectionId)
      if (!puckId) return
      if (data.type === 'theme-design:action') {
        if (isDesignAction(data.action)) runAction(dispatch, current, puckId, data.action)
        return
      }
      // A block nested in a group (the Blocks theme) is a Puck block of its own: the click
      // selects the innermost one, at any depth, rather than its section.
      const nested =
        typeof data.blockId === 'string' && data.blockId !== puckId
          ? locateBlock(current, data.blockId)
          : null
      if (nested) {
        dispatch({ type: 'setUi', ui: { itemSelector: nested } })
        setFocus(null)
        return
      }
      const at = locateBlock(current, puckId)
      if (!at) return
      dispatch({ type: 'setUi', ui: { itemSelector: at } })
      setFocus(data.blockId ? { sectionId: puckId, blockId: data.blockId } : null)
    }
    // A Layers row hovered: outline its section in the page.
    const unsubscribe = subscribeLayerHover(() => {
      const hover = getLayerHover()
      if (hover.from !== 'tree') return
      post({ type: 'theme-design:hover', sectionId: toSection(hover.id) })
    })
    const stopPlaying = onPlayAnimation(({ blockId, animation }) => {
      const sectionId = toSection(blockId)
      if (sectionId) post({ type: 'theme-design:play', sectionId, animation })
    })
    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
      unsubscribe()
      stopPlaying()
    }
  }, [frame, origin, dispatch, setFocus, requestInsert])

  // Our own theme: unsaved Theme settings (colours, fonts) repaint the page as they change.
  useEffect(() => {
    if (!own || !settings) return
    const apply: ThemePreviewApply = { type: 'theme-preview:apply', theme: settings, mode }
    frame.current?.contentWindow?.postMessage(apply, origin)
  }, [frame, own, settings, mode, origin])

  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(
      () => frame.current?.contentWindow?.postMessage(JSON.parse(message), origin),
      SETTLE_MS,
    )
    return () => clearTimeout(timer)
  }, [frame, ready, message, origin])
}
