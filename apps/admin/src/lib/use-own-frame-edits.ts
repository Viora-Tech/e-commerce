'use client'

import { stripResolved, type TemplateSection } from '@commerce/core/theme'
import type { DesignModeMessage } from '@commerce/core/theme-design-mode'
import { type RefObject, useEffect, useRef } from 'react'
import type { CustomizeDoc } from './customize-doc'
import { useCustomizePuck } from './customize-puck'
import { useOpenTemplate } from './customize-theme-context'
import { subscribeDraftsWritten } from './draft-writes'
import {
  changedNativeSections,
  changedOwnSections,
  changedTexts,
  ownFrameStructure,
} from './own-design-frame'

/** Typing pauses this long before the edited section is drawn again on the server. */
const SECTION_SETTLE_MS = 120

/** A section as stored (no resolveData output), for the page to draw. */
const stored = (block: TemplateSection): TemplateSection =>
  stripResolved({ root: {}, content: [block] }).content[0] ?? block

/**
 * Our own sections on the real-store-page canvas: sends each edit the cheapest way the page can show
 * it (`apps/storefront/src/lib/own-design-canvas.ts`), instead of having it fetch the whole page
 * after every keystroke:
 *
 * - a changed word goes over at once (`theme-design:text`), so typing shows with no round trip;
 * - a settings edit redraws just that section (`theme-design:section`), once typing settles;
 * - when the drafts are written, `theme-design:refresh` says whether the layout changed since the
 *   last one (`full`: a section added, removed, moved, shown) and which sections were edited, so
 *   the page fetches itself again only when it must.
 *
 * On an imported theme (`imported`) this covers only our sections among the theme's own, which go
 * with `theme-design:state`, as does every section's order: `full` is then only a section of ours
 * the page may not hold yet (added, duplicated, shown).
 */
export function useOwnFrameEdits(
  frame: RefObject<HTMLIFrameElement | null>,
  origin: string,
  imported: boolean,
) {
  const doc = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const open = useOpenTemplate() ?? 'home'
  const previous = useRef<CustomizeDoc | null>(null)
  const since = useRef({ full: false, sections: new Set<string>() })
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const before = previous.current
    previous.current = doc
    if (!before || before === doc) return
    const post = (message: DesignModeMessage) =>
      frame.current?.contentWindow?.postMessage(message, origin)
    const native = imported ? changedNativeSections(before, doc, open) : null
    if (native?.added) since.current.full = true
    if (!native && ownFrameStructure(before) !== ownFrameStructure(doc)) {
      since.current.full = true
      return
    }
    for (const { id, template, block } of native?.edited ?? changedOwnSections(before, doc, open)) {
      since.current.sections.add(id)
      const old = [...Object.values(before.zones).flat(), ...before.content].find(
        (s) => s.props.id === id,
      )
      for (const [from, to] of changedTexts(old?.props, block.props))
        post({ type: 'theme-design:text', sectionId: id, from, to })
      clearTimeout(timers.current.get(id))
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          post({ type: 'theme-design:section', sectionId: id, template, section: stored(block) })
        }, SECTION_SETTLE_MS),
      )
    }
  }, [doc, imported, open, frame, origin])

  // The drafts were written: the page refetches itself if the layout changed or a section could
  // not be drawn on its own.
  useEffect(() => {
    const pending = timers.current
    const unsubscribe = subscribeDraftsWritten(() => {
      const { full, sections } = since.current
      since.current = { full: false, sections: new Set() }
      frame.current?.contentWindow?.postMessage(
        { type: 'theme-design:refresh', full, sections: [...sections] },
        origin,
      )
    })
    return () => {
      unsubscribe()
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [frame, origin])
}
