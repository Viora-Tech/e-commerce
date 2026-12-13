'use client'

import { presetProps } from '@commerce/blocks/section-presets'
import { renderBlock } from '@commerce/blocks/slots'
import { defaultTheme, themeRootAttrs, themeToCss } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { type Data, resolveAllData } from '@puckeditor/core'
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { sectionSamplesContent } from '@/data/section-samples'
import { useCopy } from '@/hooks/use-copy'
import { usePreviewMode, useThemePreview } from '@/lib/customize-theme-context'
import { sampleBlocksConfig, withSampleBlocks, withSampleContent } from '@/lib/section-samples'
import SectionPreviewGuard from './section-preview-guard'

type LiveSectionPreviewProps = {
  /** The section type, from our own blocks. */
  type: string
  /** One of the styles it offers when added (`@commerce/blocks/section-presets`). */
  presetId?: string | undefined
  /** Shown while the section cannot be drawn here (it threw, or draws nothing alone). */
  fallback: ReactNode
  /**
   * `card`: as tall as the section (up to 16:9); `tile`: fills its box, showing the top; `pane`:
   * fills its box, the whole section scaled to fit and centred, laid out at a narrower page width
   * so its words stay readable when scaled down.
   */
  fit: 'card' | 'tile' | 'pane'
  className?: string
}

/** One rem in the frame, to turn the rem widths below into the iframe's pixel size. */
const REM = 16
/** The page width the section is laid out at, as on a desktop, before scaling to the box. */
const DESKTOP_WIDTH = 80 * REM
/**
 * The `pane` page width: the tablet breakpoint (48rem, inclusive), so sections keep their
 * columns, but narrow enough that the text is readable at the Add panel's scale.
 */
const PANE_WIDTH = 48 * REM
/** The page width a fit lays the section out at. */
const pageWidthFor = (fit: LiveSectionPreviewProps['fit']) =>
  fit === 'pane' ? PANE_WIDTH : DESKTOP_WIDTH
/** The frame's screen height (16:9), so `vh` sections size as on a laptop; taller ones are cut. */
const VIEW_HEIGHT = 720
/**
 * Overlays (a pop-up, a sticky bar) are hidden on a page until their trigger; the preview draws
 * them the way the editor's canvas does, in place.
 */
const OVERLAYS = new Set(['KitPopup', 'KitSticky'])
/** A section this short drew nothing worth showing. */
const MIN_HEIGHT = 8
/** How long the section has to draw something before the fallback shows. */
const SETTLE_MS = 800
const FRAME_DOC = '<!DOCTYPE html><html><head></head><body></body></html>'
/** The page in the theme's colours, the way the storefront paints it. */
const pageCss = (width: number) =>
  `html,body{margin:0;min-height:0;background:var(--color-bg);color:var(--color-ink);font-family:var(--font-body);overflow:hidden}body{width:${width}px}`

type Resolved = Data['content'][number]

/** The admin's stylesheets (Tailwind, the block styles, the theme fonts) copied into the frame. */
function mirrorStyles(target: Document): void {
  for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style'))
    target.head.appendChild(target.importNode(node, true))
}

/**
 * A section drawn live for the Add popover, like Shopify's: the real section component filled
 * with sample photos, words and products (`lib/section-samples.ts`), in the theme being edited's
 * colours, fonts and light/dark mode, laid out at desktop width in its own frame (the theme's CSS
 * variables would fight the admin's) and scaled down to the box, so it stays crisp at any size.
 * Sections that cannot draw alone show `fallback`.
 */
export default function LiveSectionPreview({
  type,
  presetId,
  fallback,
  fit,
  className,
}: LiveSectionPreviewProps) {
  // Hooks
  const words = useCopy(sectionSamplesContent)
  const editing = useThemePreview()
  const mode = usePreviewMode()
  const [config] = useState(() => sampleBlocksConfig(words, window.location.origin))
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [item, setItem] = useState<Resolved | null>(null)
  const [failed, setFailed] = useState(false)
  const [width, setWidth] = useState(0)
  const [boxHeight, setBoxHeight] = useState(0)
  const [height, setHeight] = useState(0)
  // The frame's page: the admin's styles in, then a box in its body to draw into.
  useEffect(() => {
    if (!frame) return
    const setup = () => {
      const doc = frame.contentDocument
      if (!doc?.body || doc.body.dataset.ready) return
      doc.body.dataset.ready = 'true'
      mirrorStyles(doc)
      const page = doc.createElement('style')
      page.textContent = pageCss(pageWidthFor(fit))
      doc.head.appendChild(page)
      // The section's own box, measured for the preview's height (the admin's styles may stretch
      // the body to the screen).
      const root = doc.createElement('div')
      root.style.display = 'flow-root'
      doc.body.appendChild(root)
      setHost(root)
    }
    setup()
    frame.addEventListener('load', setup)
    return () => frame.removeEventListener('load', setup)
  }, [frame, fit])
  // The theme being edited, as the storefront paints it.
  useEffect(() => {
    const doc = host?.ownerDocument
    if (!doc) return
    const theme = editing ?? defaultTheme
    const style = doc.createElement('style')
    style.textContent = themeToCss(theme)
    doc.head.appendChild(style)
    const root = doc.documentElement
    for (const [name, value] of Object.entries(themeRootAttrs(theme)))
      root.setAttribute(name, value)
    root.setAttribute('data-theme', mode)
    return () => style.remove()
  }, [host, editing, mode])
  // The section with sample content, through its own resolveData (sample products and posts).
  useEffect(() => {
    let active = true
    const defaults = (config.components[type as keyof typeof config.components]?.defaultProps ??
      {}) as Record<string, unknown>
    const props = presetId ? presetProps(type, presetId, defaults) : defaults
    // Empty slots get sample blocks first, so their pictures and words are filled too.
    const filled = withSampleContent(
      withSampleBlocks(type, props, config, words),
      words,
      window.location.origin,
      /^(Blocks|Kit)[A-Z]/.test(type),
    )
    resolveAllData(
      { root: { props: {} }, content: [{ type, props: { ...filled, id: `preview-${type}` } }] },
      config as never,
      {},
    ).then(
      (data) => active && setItem(data.content[0] ?? null),
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [config, type, presetId, words])
  // The section's height in the frame, and the box's width it scales to.
  useEffect(() => {
    if (!host || !box) return
    const observer = new ResizeObserver(() => {
      setHeight(host.offsetHeight)
      setWidth(box.clientWidth)
      setBoxHeight(box.clientHeight)
    })
    observer.observe(host)
    observer.observe(box)
    return () => observer.disconnect()
  }, [host, box])
  // Nothing drawn in time: a section that needs a store to show anything.
  useEffect(() => {
    if (!item || height >= MIN_HEIGHT) return
    const timer = setTimeout(() => setFailed(true), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [item, height])

  // Early returns
  // A type our blocks do not have (an app's block, an imported section) keeps its fallback.
  if (failed || !(type in config.components)) return <>{fallback}</>

  // Render logic
  const pageWidth = pageWidthFor(fit)
  const shown = Math.min(Math.max(height, MIN_HEIGHT), VIEW_HEIGHT)
  const byWidth = width > 0 ? width / pageWidth : 0
  // A pane fits the whole section (width or height, whichever is tighter) and centres it.
  const scale = fit === 'pane' && boxHeight > 0 ? Math.min(byWidth, boxHeight / shown) : byWidth
  const left = fit === 'pane' ? Math.max(0, (width - pageWidth * scale) / 2) : 0
  const top = fit === 'pane' ? Math.max(0, (boxHeight - shown * scale) / 2) : 0
  const drawn = item
    ? renderBlock(
        item as never,
        config.components as never,
        {
          isEditing: OVERLAYS.has(type),
          metadata: {},
          renderDropZone: () => null,
          dragRef: null,
        } as never,
      )
    : null

  return (
    <div
      ref={setBox}
      className={cn('relative overflow-hidden bg-muted', className)}
      style={fit === 'card' ? { height: scale ? shown * scale : undefined } : undefined}
    >
      {fit === 'card' && !scale ? <div className="aspect-video w-full" /> : null}
      <iframe
        ref={setFrame}
        srcDoc={FRAME_DOC}
        title={type}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
        style={{
          width: pageWidth,
          height: VIEW_HEIGHT,
          transform: `translate(${left}px, ${top}px) scale(${scale})`,
          // A pane shows only the section, not the empty page below it.
          clipPath: fit === 'pane' ? `inset(0 0 ${VIEW_HEIGHT - shown}px 0)` : undefined,
        }}
      />
      {host && drawn
        ? createPortal(
            <SectionPreviewGuard onError={() => setFailed(true)}>{drawn}</SectionPreviewGuard>,
            host,
          )
        : null}
    </div>
  )
}
