import { createContext, useContext } from 'react'
import type { InsertTarget } from './customize-insert'

/** A box on the admin's screen (viewport pixels) the Add popover opens beside. */
export type InsertAnchor = { x: number; y: number; width: number; height: number }

/** Where to add (zone and index) and the "+" that asked, for the popover to sit beside. */
export type InsertRequest = InsertTarget & {
  anchor: InsertAnchor
  /** Beside the anchor (the rail's "+") rather than under it (the canvas pill). */
  side?: 'right' | 'bottom' | undefined
}

/**
 * Lets anything inside the editor (the canvas "Add section" pill, in the preview frame or the
 * real store page; the rail's "+"; the `/` key) open the Add popover for an exact position.
 * `CustomizeLayout` provides it and anchors the popover to `anchor` in the admin document, so
 * nothing has to be positioned across the frame edge.
 */
export const InsertContext = createContext<(request: InsertRequest) => void>(() => {})

export const useRequestInsert = () => useContext(InsertContext)

/** An element's box in the admin's viewport, for `InsertRequest.anchor`. */
export function anchorOf(el: Element): InsertAnchor {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

/**
 * A box measured inside a frame (its own viewport pixels) in the admin's viewport: the frame's
 * place plus the box scaled by the canvas zoom (the frame is drawn at its device width, scaled).
 */
export function anchorInFrame(frame: Element, box: InsertAnchor): InsertAnchor {
  const f = frame.getBoundingClientRect()
  const width = (frame as HTMLElement).offsetWidth || f.width
  const scale = width > 0 ? f.width / width : 1
  return {
    x: f.left + box.x * scale,
    y: f.top + box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  }
}
