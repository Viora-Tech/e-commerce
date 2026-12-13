'use client'

import { GROUP_SECTIONS, MAX_BLOCK_DEPTH, SINGLE_SECTIONS } from '@commerce/core/theme'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import { useGetPuck } from '@puckeditor/core'
import { useReducedMotion } from 'motion/react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import { deleteWithCollapse } from '@/lib/customize-canvas-motion'
import { copiedBlock, copyBlock } from '@/lib/customize-clipboard'
import { type CustomizeDoc, MAIN_ZONE } from '@/lib/customize-doc'
import { groupForZone, sectionName } from '@/lib/customize-insert'
import { useCustomizePuck } from '@/lib/customize-puck'
import { fitsInZone, insertCopyActions, stepActions, zoneItems } from '@/lib/customize-slots'
import { useStorageScope } from '@/lib/storage-scope'

const EDITABLE_TAGS = new Set(['input', 'textarea', 'select'])

/**
 * Shortcuts on top of Puck's own, for sections and nested blocks alike:
 *
 * - Cmd/Ctrl+D duplicates the selection (Puck doesn't wire this up itself), except a section
 *   there is one of per page (header, footer, main), which only moves and hides;
 * - Cmd/Ctrl+C copies it, children and all, and Cmd/Ctrl+V pastes a fresh copy
 *   (new ids) after the selection, or at the end of the template;
 * - Cmd/Ctrl+Shift+H hides it on the page, or shows it again (Figma 696:87006);
 * - Alt+Up / Alt+Down move it one place within its zone;
 * - Delete/Backspace is intercepted so it plays the same collapse the canvas
 *   overlay and the Sections tree use before removing (Puck's own handler, on
 *   both the admin document and the iframe, removes instantly, so this
 *   pre-empts it on the capture phase);
 * - Escape deselects, back to the right panel's "Select a section" state, unless it was meant
 *   for an open menu or dialog, or the panel is hidden (full view's Esc is its own).
 *
 * Undo/redo stay Puck's global hotkeys. None of these fire while typing in a
 * field or with text selected. Renders nothing; mounted once inside `<Puck>`.
 */
export default function CustomizeHotkeys() {
  // Hooks
  const copy = useCopy(customizeContent.clipboard)
  const nestCopy = useCopy(customizeLayersContent.nesting)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const getPuck = useGetPuck()
  // Re-attaching on selection keeps the listener on the preview iframe's document,
  // which may not exist yet when the editor first mounts.
  const selectionKey = useCustomizePuck((s) => JSON.stringify(s.appState.ui.itemSelector))
  const reducedMotion = useReducedMotion()
  const storageScope = useStorageScope()

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (EDITABLE_TAGS.has(target.tagName.toLowerCase()) || target.isContentEditable)

    const hasTextSelection = (e: KeyboardEvent) => {
      const doc = e.target instanceof Node ? (e.target.ownerDocument ?? document) : document
      return (doc.getSelection()?.toString() ?? '') !== ''
    }

    const current = () => {
      const puck = getPuck()
      const selector = puck.appState.ui.itemSelector
      const data = puck.appState.data as unknown as CustomizeDoc
      if (!selector) return { data, selector: null, zone: MAIN_ZONE, items: [], block: null }
      const zone = selector.zone ?? MAIN_ZONE
      const items = zoneItems(data, zone)
      return { data, selector, zone, items, block: items[selector.index] ?? null }
    }

    const labelOf = (type: string) => getPuck().config.components[type]?.label ?? type

    const handleDuplicate = (e: KeyboardEvent) => {
      const { selector, zone, block } = current()
      if (!selector || !block) return
      e.preventDefault()
      // The header, footer and main section are one per page: the menus offer no Duplicate.
      if (SINGLE_SECTIONS.has(block.type)) return
      dispatch({ type: 'duplicate', sourceIndex: selector.index, sourceZone: zone })
    }

    const handleCopy = (e: KeyboardEvent) => {
      const { block } = current()
      if (!block || hasTextSelection(e)) return
      e.preventDefault()
      copyBlock(storageScope, block)
      toast.success(copy.copied(sectionName(block, labelOf(block.type))))
    }

    const handlePaste = (e: KeyboardEvent) => {
      const block = copiedBlock(storageScope)
      if (!block) return
      e.preventDefault()
      const { data, selector, zone } = current()
      const target = selector
        ? { zone, index: selector.index + 1 }
        : { zone: MAIN_ZONE, index: zoneItems(data, MAIN_ZONE).length }
      const group = groupForZone(target.zone)
      // An imported theme's own sections go in its groups as well as its templates.
      const allowed = group
        ? GROUP_SECTIONS[group].includes(block.type) || block.type === LIQUID_SECTION
        : !SINGLE_SECTIONS.has(block.type)
      if (!allowed) {
        toast.error(copy.cannotPaste)
        return
      }
      if (!fitsInZone(data, target.zone, block)) {
        toast.error(nestCopy.tooDeep(MAX_BLOCK_DEPTH))
        return
      }
      const count = zoneItems(data, target.zone).length
      for (const action of insertCopyActions(target, block, count)) dispatch(action)
      toast.success(copy.pasted(sectionName(block, labelOf(block.type))))
    }

    const handleHide = (e: KeyboardEvent) => {
      const { selector, zone, block } = current()
      if (!selector || !block) return
      e.preventDefault()
      dispatch({
        type: 'replace',
        destinationIndex: selector.index,
        destinationZone: zone,
        data: { ...block, props: { ...block.props, _hidden: block.props._hidden !== true } },
      })
    }

    const handleMove = (e: KeyboardEvent, step: -1 | 1) => {
      const { selector, zone, items } = current()
      if (!selector) return
      e.preventDefault()
      for (const action of stepActions(zone, selector.index, items.length, step)) dispatch(action)
    }

    const handleDelete = (e: KeyboardEvent) => {
      const { selector, zone, block } = current()
      if (!selector || !block || SINGLE_SECTIONS.has(block.type)) return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      const doc = e.target instanceof Node ? (e.target.ownerDocument ?? document) : document
      const el = doc.querySelector<HTMLElement>(`[data-puck-component="${block.props.id}"]`)
      deleteWithCollapse(dispatch, { index: selector.index, zone }, el, reducedMotion === true)
    }

    const handleDeselect = (e: KeyboardEvent) => {
      const inPopup =
        e.target instanceof Element &&
        e.target.closest(
          '[role="dialog"], [role="menu"], [role="listbox"], [data-slot$="-content"]',
        )
      const inspector = document.querySelector<HTMLElement>('[data-inspector]')
      if (inPopup || !inspector || inspector.hidden) return
      dispatch({ type: 'setUi', ui: { itemSelector: null } })
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return
      const key = e.key.toLowerCase()
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.shiftKey && key === 'h') handleHide(e)
      else if (mod && key === 'd') handleDuplicate(e)
      else if (mod && key === 'c') handleCopy(e)
      else if (mod && key === 'v') handlePaste(e)
      else if (e.altKey && key === 'arrowup') handleMove(e, -1)
      else if (e.altKey && key === 'arrowdown') handleMove(e, 1)
      else if (key === 'delete' || key === 'backspace') handleDelete(e)
      else if (key === 'escape' && !mod && !e.altKey) handleDeselect(e)
    }

    if (!selectionKey) return
    const docs = [document]
    const iframeDoc = document.querySelector('iframe')?.contentDocument
    if (iframeDoc) docs.push(iframeDoc)
    for (const doc of docs) doc.addEventListener('keydown', handleKeyDown, true)
    return () => {
      for (const doc of docs) doc.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [copy, nestCopy, dispatch, getPuck, reducedMotion, selectionKey, storageScope])

  // Render logic
  return null
}
