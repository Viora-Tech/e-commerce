'use client'

import {
  type DesignAction,
  type DesignModeMessage,
  isDesignAction,
  isDesignModeMessage,
} from '@commerce/core/theme-design-mode'
import type { PuckAction } from '@puckeditor/core'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { requestAskAi } from './customize-canvas-events'
import type { CustomizeDoc } from './customize-doc'
import { sectionName } from './customize-insert'
import { anchorInFrame, useRequestInsert } from './customize-insert-context'
import { getLayerHover, setLayerHover, subscribeLayerHover } from './customize-layers'
import { useCustomizePuck } from './customize-puck'
import { locateBlock, zoneItems } from './customize-slots'
import { useImportedTheme, useLiquidBlocks } from './customize-theme-context'
import {
  designFrameSelection,
  designFrameZones,
  puckIdForSection,
  sectionIdForPuck,
} from './liquid-design-frame'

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
 * "Add section" pill opens the Add popover after it, hovering lights its Layers row (and a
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
  const schemas = theme?.schemas ?? NONE
  const locale = theme?.schemaLocale ?? NONE
  // Serialising every section is the costly part: only when the page or selection changed.
  const message = useMemo(
    () =>
      JSON.stringify({
        type: 'theme-design:state',
        zones: designFrameZones(doc, schemas, locale),
        selected: designFrameSelection(doc, schemas, selectedId, focus),
        inspector,
      }),
    [doc, schemas, locale, selectedId, focus, inspector],
  )
  // The latest doc and callbacks for the message handler, without re-subscribing on every edit.
  const latest = useRef({ doc, schemas, onPage })

  useEffect(() => {
    latest.current = { doc, schemas, onPage }
  })

  useEffect(() => {
    const post = (data: DesignModeMessage) =>
      frame.current?.contentWindow?.postMessage(data, origin)
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      if (!isDesignModeMessage(event.data)) return
      const data = event.data
      const { doc: current, schemas: known } = latest.current
      if (data.type === 'theme-design:ready') {
        setReady((n) => n + 1)
        if (typeof data.path === 'string' && data.path.startsWith('/'))
          latest.current.onPage(data.path)
        return
      }
      if (data.type === 'theme-design:hovered') {
        setLayerHover(
          data.sectionId ? puckIdForSection(current, known, data.sectionId) : null,
          'canvas',
        )
        return
      }
      // The page's "Add section" pill: the Add popover beside it, adding after that section.
      if (data.type === 'theme-design:add') {
        const puckId = puckIdForSection(current, known, data.sectionId)
        const at = puckId ? locateBlock(current, puckId) : null
        const el = frame.current
        if (!at || !el || typeof data.rect !== 'object' || data.rect === null) return
        requestInsert({ zone: at.zone, index: at.index + 1, anchor: anchorInFrame(el, data.rect) })
        return
      }
      if (data.type !== 'theme-design:clicked' && data.type !== 'theme-design:action') return
      const puckId = puckIdForSection(current, known, data.sectionId)
      if (!puckId) return
      if (data.type === 'theme-design:action') {
        if (isDesignAction(data.action)) runAction(dispatch, current, puckId, data.action)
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
      const { doc: current, schemas: known } = latest.current
      post({ type: 'theme-design:hover', sectionId: sectionIdForPuck(current, known, hover.id) })
    })
    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
      unsubscribe()
    }
  }, [frame, origin, dispatch, setFocus, requestInsert])

  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(
      () => frame.current?.contentWindow?.postMessage(JSON.parse(message), origin),
      SETTLE_MS,
    )
    return () => clearTimeout(timer)
  }, [frame, ready, message, origin])
}
