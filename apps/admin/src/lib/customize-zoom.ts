/**
 * SOURCE OF TRUTH KEYWORDS: canvas zoom, DEVICE_PX, PREVIEW_WIDTHS, ZOOM_STEPS, fitZoom, CanvasZoomContext
 * WHAT:  The Customize canvas's design widths and zoom: the page is laid out at the device's
 *        real width (1440 / 834 / 390 px, Figma 696:89327) or at a width picked from the menu
 *        (Figma 1307:12305), and scaled to Fit, or to a fixed 50, 75 or 100 %.
 * WHY:   A desktop preview squeezed into the space between the panels showed the tablet layout;
 *        drawing it at 1440 px and scaling keeps what the merchant sees true to the store.
 * WHERE: `customize-layout.tsx` scales the frame, `customize-top-bar.tsx` shows "1440 · 60 %",
 *        `preview-frame.tsx` hands the zoom to the canvas (`--canvas-zoom`) so the toolbar,
 *        "+" line and outlines keep their size.
 */

import { createContext, useContext } from 'react'
import type { PreviewDevice } from '@/components/themes/theme-preview'

/** The width each preview device is laid out at, in CSS pixels. */
export const DEVICE_PX: Record<PreviewDevice, number> = { desktop: 1440, tablet: 834, mobile: 390 }

/** The widths the menu offers, each with the device it belongs to (its name in `bar.zoom.widths`). */
export const PREVIEW_WIDTHS = [
  { px: 1440, device: 'desktop', name: 'desktop' },
  { px: 1280, device: 'desktop', name: 'laptop' },
  { px: 1024, device: 'tablet', name: 'tablet' },
  { px: 834, device: 'tablet', name: 'smallTablet' },
  { px: 390, device: 'mobile', name: 'phone' },
] as const

/** A width picked from the menu. It belongs to its device: switching device drops it. */
export type PickedWidth = { px: number; device: PreviewDevice }

/** The width `device` is laid out at: the picked one while it belongs to this device. */
const deviceWidth = (device: PreviewDevice, picked: PickedWidth | null): number =>
  picked?.device === device ? picked.px : DEVICE_PX[device]

/** The fixed zoom levels, smallest first. */
export const ZOOM_STEPS = [0.5, 0.75, 1] as const

const MIN_ZOOM = 0.25

/** "fit" follows the space available; a number is a fixed zoom. */
export type CanvasZoom = 'fit' | number

/** The zoom that fits `devicePx` into `availablePx`: never above 100 %, whole percents. */
export function fitZoom(devicePx: number, availablePx: number): number {
  if (devicePx <= 0 || availablePx <= 0) return 1
  return Math.max(MIN_ZOOM, Math.min(1, Math.floor((availablePx / devicePx) * 100) / 100))
}

/**
 * The width the page is laid out at and the zoom it is drawn at. Full view at desktop width uses
 * the window's own width, edge to edge; tablet and phone keep theirs, centred. At Fit, a desktop
 * page with no picked width also takes any width past its 1440 px, so the canvas fills the space.
 */
export function canvasView(view: {
  device: PreviewDevice
  picked: PickedWidth | null
  mode: CanvasZoom
  roomWidth: number
  full: boolean
}): { fullBleed: boolean; devicePx: number; zoom: number } {
  const { device, picked, mode, roomWidth } = view
  const desktop = device === 'desktop'
  const fullBleed = view.full && desktop && roomWidth > 0
  const fills =
    desktop && picked?.device !== device && mode === 'fit' && roomWidth > DEVICE_PX.desktop
  const devicePx = fullBleed || fills ? roomWidth : deviceWidth(device, picked)
  if (fullBleed) return { fullBleed, devicePx, zoom: 1 }
  return { fullBleed, devicePx, zoom: mode === 'fit' ? fitZoom(devicePx, roomWidth) : mode }
}

/** "60 %" */
export const zoomLabel = (zoom: number) => `${Math.round(zoom * 100)} %`

/** The canvas's zoom as a CSS custom property on the preview's root (unitless). */
export const CANVAS_ZOOM_VAR = '--canvas-zoom'

/**
 * Editor chrome drawn inside the canvas (toolbar, "+" line) undoes the canvas zoom with CSS
 * `zoom`, so it stays the same size on screen at any zoom, and its hit area with it.
 */
export const UNZOOMED = '[zoom:calc(1/var(--canvas-zoom,1))]'

type CanvasZoomState = {
  /** The zoom the canvas is drawn at now (Fit resolved to a number). */
  zoom: number
  mode: CanvasZoom
  /** The width the page is laid out at. */
  devicePx: number
  setMode: (mode: CanvasZoom) => void
  /** Lays the page out at a picked width; null goes back to the device's own. */
  setWidth: (width: PickedWidth | null) => void
}

/** The canvas's zoom and its control. `CustomizeLayout` provides it; 100 % outside Customize. */
export const CanvasZoomContext = createContext<CanvasZoomState>({
  zoom: 1,
  mode: 'fit',
  devicePx: DEVICE_PX.desktop,
  setMode: () => {},
  setWidth: () => {},
})

export const useCanvasZoom = () => useContext(CanvasZoomContext)
