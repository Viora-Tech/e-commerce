'use client'

import { type ReactNode, useDeferredValue, useState, useSyncExternalStore } from 'react'
import {
  lastRefreshSeq,
  readSectionOverride,
  subscribeSectionOverrides,
} from '@/lib/design-section-overrides'

type DesignSectionSlotProps = {
  /** The section's Puck id; the editor's marks find it as `#shopify-section-<id>`. */
  id: string
  /** The section as the server drew it with the page. */
  children: ReactNode
}

const none = () => undefined

/**
 * One of our own theme's sections in a theme preview: a box-less wrapper (the page lays out as on
 * the store) that the editor's marks find the section by (`liquid-design-overlay.ts`). In
 * Customize's canvas it also shows the section as the editor last redrew it on its own after a
 * settings edit (`lib/design-section-overrides.ts`), until the page is fetched again: a fresh
 * server copy replaces every render requested before that fetch began.
 */
export default function DesignSectionSlot({ id, children }: DesignSectionSlotProps) {
  // Hooks
  // Deferred: a redrawn section can bring a part this page has not downloaded yet
  // (`lib/section-parts.ts`); the section on screen stays until it is here.
  const override = useDeferredValue(
    useSyncExternalStore(subscribeSectionOverrides, () => readSectionOverride(id), none),
  )
  const [server, setServer] = useState(children)
  const [ignoreUpTo, setIgnoreUpTo] = useState(0)

  // Render logic
  // A new server copy (the page was fetched again): renders asked for before that are older.
  if (server !== children) {
    setServer(children)
    setIgnoreUpTo(lastRefreshSeq())
  }
  const shown = override && override.seq > ignoreUpTo ? override.node : children

  return (
    <div id={`shopify-section-${id}`} className="contents">
      {shown}
    </div>
  )
}
